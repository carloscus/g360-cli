/**
 * @file src/commands/sync-check.js
 * @description Comando `g360 sync-check`: auditoría read-only de drift
 * local↔remoto por API (GitHub). Exporta `syncCheck(options, deps)` que
 * devuelve 0/1/2 y, con --json, imprime un solo documento JSON a stdout.
 *
 * Exit codes: 0 ok · 1 drift · 2 error global (repo no válido, projects no
 * encontrado, sin repos, slug inválido, API, etc.).
 *
 * Read-only: ghApi solo GET; git local solo rev-parse/symbolic-ref/config/
 * status/rev-list/cat-file (vía objectExists/git-objects). Sin fetch/push/
 * remote/get-url/update-ref/for-each-ref/show-ref.
 */

import path from 'node:path';

import chalk from 'chalk';
import {
  resolveRepoTarget,
  resolveProjectsDir,
  discoverRepos,
} from '../lib/synccheck/discovery.js';
import {
  currentBranch,
  isDirty,
  trackingConfig,
  trackingSha,
  aheadBehind,
  objectExists,
  leerEstadoLocal,
} from '../lib/synccheck/local.js';
import {
  slugFromRemote,
  remoteBranches,
  ERROR as REMOTE_ERROR,
} from '../lib/synccheck/remote.js';
import { redactToken } from '../lib/apipush/gh-shell.js';

// Códigos de error globales (compartidos con discovery/remote).
export const ERROR = {
  SIN_REPOS: 'SIN_REPOS',
  PROJECTS_NO_ENCONTRADO: 'PROJECTS_NO_ENCONTRADO',
  REPO_NO_VALIDO: 'REPO_NO_VALIDO',
  SLUG_INVALIDO: 'SLUG_INVALIDO',
  GIT_ERROR: 'GIT_ERROR',
  API_ERROR: 'API_ERROR',
  RESPUESTA_API_INVALIDA: 'RESPUESTA_API_INVALIDA',
  API_PAGINACION_EXCEDIDA: 'API_PAGINACION_EXCEDIDA',
};

const MAIN = 'main';

// Dependencias locales reales (inyectables en tests para forzar errores de
// lectura sin tocar el filesystem real).
const localReal = {
  currentBranch,
  isDirty,
  trackingConfig,
  trackingSha,
  aheadBehind,
  objectExists,
  leerEstadoLocal,
};

/**
 * Crea un objeto de error de repo estandarizado.
 * @param {string} codigo
 * @param {string} mensaje
 * @returns { {codigo:string, mensaje:string} }
 */
function repoError(codigo, mensaje) {
  return { codigo, mensaje };
}

/**
 * Estructura base de una rama (sin rellenar).
 * @param {string} nombre
 * @returns {Object}
 */
function ramaBase(nombre) {
  return {
    nombre,
    presencia: 'ambos',
    estado: 'ok',
    localSha: null,
    remotoSha: null,
    ahead: null,
    behind: null,
    tracking: {
      configurado: false,
      remote: null,
      merge: null,
      ref: null,
      sha: null,
      coincideRemoto: false,
    },
    motivos: [],
  };
}

/**
 * Analiza una rama de un repo: combina presencia local/remota, SHAs,
 * tracking, ahead/behind y estado (ok/drift/no-verificable).
 * @param {Object} ctx { cwd, slug, ramasRemoto (Map nombre→sha),
 *   configTracking (Map), localShaMap (Map nombre→sha|null), local }
 * @param {string} nombre
 * @param {boolean} esMain
 * @returns {Object} rama
 */
function analizarRama(ctx, nombre, esMain = false) {
  const { cwd, ramasRemoto, configTracking, localShaMap, local } = ctx;
  const rama = ramaBase(nombre);

  const localSha = localShaMap.get(nombre) ?? null;
  const remotoSha = ramasRemoto.get(nombre) ?? null;
  const hayLocal = localSha !== null;
  const hayRemoto = remotoSha !== null;

  // Presencia.
  if (hayLocal && hayRemoto) rama.presencia = 'ambos';
  else if (hayLocal && !hayRemoto) rama.presencia = 'solo-local';
  else if (!hayLocal && hayRemoto) rama.presencia = 'solo-remota';
  else rama.presencia = esMain ? 'ausente' : 'ambos'; // main ausente en ambos

  rama.localSha = hayLocal ? localSha : null;
  rama.remotoSha = hayRemoto ? remotoSha : null;

  // Tracking. Se lee tracking.sha solo si la rama es local o tiene config de
  // tracking (evita spawns de git innecesarios en ramas solo-remotas sin
  // configuración).
  const cfg = configTracking.get(nombre) || { remote: null, merge: null };
  const configurado = cfg.remote === 'origin' && cfg.merge === `refs/heads/${nombre}`;
  const ref = `refs/remotes/origin/${nombre}`;
  let sha = null;
  if (hayLocal || configTracking.has(nombre)) {
    sha = local.trackingSha(cwd, nombre);
  }
  const coincideRemoto = sha !== null && sha === remotoSha;
  rama.tracking = {
    configurado,
    remote: cfg.remote,
    merge: cfg.merge,
    ref,
    sha,
    coincideRemoto,
  };

  // Motivos y estado. (rama.motivos ya existe desde ramaBase; no crear uno nuevo.)
  const motivos = rama.motivos;

  // Caso main ausente en ambos lados.
  if (esMain && rama.presencia === 'ausente') {
    rama.estado = 'ok';
    return rama;
  }

  // Solo-local / solo-remota.
  if (rama.presencia === 'solo-local') {
    motivos.push('SOLO_LOCAL');
    rama.estado = 'drift';
    rama.ahead = null;
    rama.behind = null;
    if (!configurado) motivos.push('TRACKING_FALTANTE');
    else if (!coincideRemoto) motivos.push('TRACKING_STALE');
    return rama;
  }
  if (rama.presencia === 'solo-remota') {
    motivos.push('SOLO_REMOTA');
    rama.estado = 'drift';
    rama.ahead = null;
    rama.behind = null;
    if (!configurado) motivos.push('TRACKING_FALTANTE');
    else if (!coincideRemoto) motivos.push('TRACKING_STALE');
    return rama;
  }

  // Presencia ambos.
  const mismoSha = localSha === remotoSha;
  if (mismoSha) {
    // Mismo SHA: ahead/behind son 0 sin necesidad de objectExists ni rev-list.
    rama.ahead = 0;
    rama.behind = 0;
    if (!configurado) {
      motivos.push('TRACKING_FALTANTE');
      rama.estado = 'drift';
      return rama;
    }
    if (!coincideRemoto) {
      motivos.push('TRACKING_STALE');
      rama.estado = 'drift';
      return rama;
    }
    rama.estado = 'ok';
    return rama;
  }

  // SHA distinto.
  motivos.push('SHA_DIFERENTE');
  const remotoExisteLocalmente = local.objectExists(cwd, remotoSha);
  if (!remotoExisteLocalmente) {
    motivos.push('NO_VERIFICABLE');
    rama.estado = 'no-verificable';
    rama.ahead = null;
    rama.behind = null;
    if (!configurado) motivos.push('TRACKING_FALTANTE');
    else if (!coincideRemoto) motivos.push('TRACKING_STALE');
    return rama;
  }
  // Verificable, SHAs distintos → drift, computamos ahead/behind. El error se
  // propaga y el caller de analizarRepo lo mapea a GIT_ERROR (conserva el mensaje).
  const ab = local.aheadBehind(cwd, localSha, remotoSha);
  rama.ahead = ab.ahead;
  rama.behind = ab.behind;
  if (!configurado) motivos.push('TRACKING_FALTANTE');
  else if (!coincideRemoto) motivos.push('TRACKING_STALE');
  rama.estado = 'drift';
  return rama;
}

/**
 * Analiza un repo completo: slug, ramas remotas, local + main, dirty, estado.
 * @param {Object} params
 * @param {string} params.cwd - ruta del repo
 * @param {Function} params.ghApi
 * @param {Object} params.local - dependencias de lectura local (inyectables)
 * @returns { Promise<Object> } objeto repo para el documento de salida
 */
async function analizarRepo({ cwd, ghApi, local }) {
  const nombre = path.basename(cwd);
  let errorRepo = null;

  // Slug (read-only, desde remote.origin.url).
  let slug = null;
  let slugErr = null;
  try {
    slug = slugFromRemote(cwd);
    if (!slug) slugErr = repoError(REMOTE_ERROR.SLUG_INVALIDO, 'No se pudo resolver el slug de GitHub desde remote.origin.url (host no GitHub o URL no parseable).');
  } catch (err) {
    slugErr = repoError(REMOTE_ERROR.GIT_ERROR, `Error leyendo remote.origin.url: ${redactErr(err)}`);
  }
  if (slugErr) errorRepo = slugErr;

  // Rama actual y detached.
  let ramaActual = null;
  let headDetached = false;
  try {
    const rb = local.currentBranch(cwd);
    if (rb === null) { ramaActual = null; headDetached = true; }
    else ramaActual = rb;
  } catch {
    ramaActual = null; headDetached = true;
  }

  // Dirty.
  let dirty = null;
  let dirtyErr = null;
  try {
    dirty = local.isDirty(cwd);
  } catch (err) {
    dirty = null;
    dirtyErr = repoError(REMOTE_ERROR.GIT_ERROR, `Error leyendo estado de árbol (status): ${redactErr(err)}`);
    if (!errorRepo) errorRepo = dirtyErr;
  }

  // SHA locales de todas las ramas (un rev-parse por rama local).
  let localShaMap = new Map();
  let ramasLocalesErr = null;
  try {
    localShaMap = local.leerEstadoLocal(cwd).localShaMap;
  } catch (err) {
    ramasLocalesErr = repoError(REMOTE_ERROR.GIT_ERROR, `Error listando ramas locales: ${redactErr(err)}`);
    if (!errorRepo) errorRepo = ramasLocalesErr;
    localShaMap = new Map();
  }

  // Tracking config.
  let configTracking = new Map();
  let configErr = null;
  try {
    configTracking = local.trackingConfig(cwd);
  } catch (err) {
    configErr = repoError(REMOTE_ERROR.GIT_ERROR, `Error leyendo config de tracking: ${redactErr(err)}`);
    if (!errorRepo) errorRepo = configErr;
    configTracking = new Map();
  }

  // Ramas remotas vía API (solo si slug OK).
  let ramasRemoto = new Map();
  let apiErr = null;
  if (!slugErr) {
    try {
      ramasRemoto = await remoteBranches(slug, ghApi);
    } catch (err) {
      apiErr = mapearErrorApi(err, slug);
      if (!errorRepo) errorRepo = apiErr;
    }
  }

  // Construir ramas (incluyendo main siempre).
  const ramas = [];
  const nombresRama = new Set([...localShaMap.keys(), ...ramasRemoto.keys(), MAIN]);

  let noVerificables = 0;
  let algunaDrift = false;
  let algunaRamaNoVerificable = false;

  for (const nombre of [...nombresRama].sort()) {
    const esMain = nombre === MAIN;
    try {
      const r = analizarRama({ cwd, slug, ramasRemoto, configTracking, localShaMap, local }, nombre, esMain);
      if (r.estado === 'no-verificable') { noVerificables += 1; algunaRamaNoVerificable = true; }
      if (r.estado === 'drift') algunaDrift = true;
      ramas.push(r);
    } catch (err) {
      // Error de lectura necesaria en esta rama (p.ej. rev-list falló).
      const e = mapearErrorGit(err);
      if (!errorRepo) errorRepo = e;
    }
  }

  // Si la API falló, no pisar error previo; ramas se vacía (spec: conservar ramaActual/dirty si se conocieron).
  if (apiErr) {
    if (!errorRepo) errorRepo = apiErr;
    ramas.length = 0;
    noVerificables = 0;
    algunaRamaNoVerificable = false;
  }
  // Si el slug es inválido, no afirmamos ramas (H-03).
  if (slugErr) {
    ramas.length = 0;
    noVerificables = 0;
  }
  // Errores de lectura local: no afirmamos ramas (estado ya es error, dirty null si aplica).
  if (slugErr || ramasLocalesErr || configErr) {
    ramas.length = 0;
    noVerificables = 0;
    algunaRamaNoVerificable = false;
  }

  // Determinar estado del repo.
  let estado = 'ok';
  if (errorRepo) estado = 'error';
  else if (dirty === true) estado = 'drift';
  else if (algunaDrift || algunaRamaNoVerificable) estado = 'drift';

  const mainEncontrada = ramas.find((r) => r.nombre === MAIN) || null;

  return {
    nombre,
    ruta: cwd,
    slug,
    estado,
    ramaActual,
    headDetached,
    dirty,
    ramas,
    main: mainEncontrada,
    error: errorRepo ? repoError(errorRepo.codigo, errorRepo.mensaje) : null,
    _noVerificables: noVerificables,
    _esError: estado === 'error',
    _esDrift: estado === 'drift',
  };
}

function redactErr(err) {
  return redactToken(err?.message || String(err));
}

/**
 * Mapea un error de git/local a GIT_ERROR.
 * @param {Error} err
 * @returns { {codigo,mensaje} }
 */
function mapearErrorGit(err) {
  const mensaje = redactErr(err);
  return repoError(REMOTE_ERROR.GIT_ERROR, `Error de git: ${mensaje}`);
}

/**
 * Mapea un error de la API (ghApi) a un objeto de error de repo.
 * @param {Error} err
 * @param {string} slug
 * @returns { {codigo,mensaje} }
 */
function mapearErrorApi(err, slug) {
  if (err.code === REMOTE_ERROR.API_PAGINACION_EXCEDIDA) {
    return repoError(REMOTE_ERROR.API_PAGINACION_EXCEDIDA, `Paginación de la API excedida (máx 50 páginas) para ${slug}.`);
  }
  if (err.code === REMOTE_ERROR.RESPUESTA_API_INVALIDA) {
    return repoError(REMOTE_ERROR.RESPUESTA_API_INVALIDA, `Respuesta inválida de la API de GitHub para ${slug}.`);
  }
  if (err.code === REMOTE_ERROR.API_ERROR) {
    let mensaje = err.message || `Error de la API de GitHub para ${slug}.`;
    if (err.httpStatus === 403 || err.httpStatus === 429) {
      mensaje = `Límite de la API de GitHub alcanzado o acceso denegado para ${slug}.`;
    } else if (err.httpStatus === 404) {
      mensaje = `Repo ${slug} inaccesible o slug inválido en GitHub.`;
    }
    return repoError(REMOTE_ERROR.API_ERROR, mensaje);
  }
  return repoError(REMOTE_ERROR.API_ERROR, redactErr(err) || `Error de la API de GitHub para ${slug}.`);
}

/**
 * Documento de salida (global).
 * @param {Object} params
 * @returns {Object}
 */
function buildDoc({ modo, objetivo, repos, estado, resumen, error }) {
  return {
    schemaVersion: 1,
    comando: 'sync-check',
    modo,
    objetivo,
    estado,
    resumen,
    repos,
    error,
  };
}

/**
 * Salida humana (no-json).
 * @param {Object} doc
 */
function salidaHumana(doc) {
  const { modo, objetivo, estado, resumen, repos, error } = doc;
  const titulo = modo === 'ecosystem' ? 'ecosystem' : 'repo';
  console.log(`🔍 g360 sync-check — ${titulo}`);
  console.log(`Objetivo: ${objetivo}`);

  // Línea de error global si aplica (H-05).
  if (error) {
    console.log(`error: ${error.codigo}: ${error.mensaje}`);
  }
  console.log();

  for (const repo of repos) {
    const slugTxt = repo.slug ? `(${repo.slug})` : '(sin slug)';
    let badge;
    if (repo.estado === 'ok') badge = chalk.green('[ok]');
    else if (repo.estado === 'drift') badge = chalk.yellow('[drift]');
    else badge = chalk.red('[error]');
    console.log(`${badge} ${repo.nombre} ${slugTxt}`);
    console.log(`  Árbol sucio: ${repo.dirty === true ? 'sí' : repo.dirty === false ? 'no' : 'desconocido'}`);

    if (repo.error) {
      console.log(`  error: ${repo.error.codigo}: ${repo.error.mensaje}`);
      console.log();
      continue;
    }

    for (const r of repo.ramas) {
      let pres = r.presencia;
      let ahead = r.ahead === null ? '-' : String(r.ahead);
      let behind = r.behind === null ? '-' : String(r.behind);
      let tracking;
      if (r.presencia !== 'ambos') tracking = 'n/a';
      else if (!r.tracking.configurado) tracking = 'faltante';
      else if (!r.tracking.coincideRemoto) tracking = 'stale';
      else tracking = 'ok';
      console.log(
        `  ${r.nombre}: presencia=${pres}; ahead=${ahead}; behind=${behind}; tracking=${tracking}; estado=${r.estado}`
      );
      for (const motivo of r.motivos) {
        if (motivo === 'NO_VERIFICABLE') {
          console.log(`    no verificable: el SHA remoto no existe localmente`);
        }
      }
    }
    console.log();
  }

  const nv = resumen.noVerificables;
  console.log(
    `Resumen: ${resumen.repos} repos · ${resumen.ok} ok · ${resumen.drift} drift · ${nv} no verificables · ${resumen.errores} errores`
  );

  if (estado === 'error') console.log('❌ Error: la auditoría no se completó.');
  else if (estado === 'drift') console.log('⚠️  Drift detectado.');
  else console.log('✅ Sin drift.');
}

/**
 * Punto de entrada público. Devuelve 0/1/2. Con options.json imprime un solo
 * console.log(JSON.stringify(doc)) a stdout (sin banners).
 * @param {Object} options = {}
 * @param {Object} options.dir - ruta target (default '.')
 * @param {boolean} options.ecosystem
 * @param {boolean} options.json
 * @param {Object} deps = {}
 * @param {Function} deps.gh - ghApi(endpoint, method) (default real)
 * @param {Object} deps.local - dependencias de lectura local (default reales)
 * @returns {Promise<number>}
 */
export async function syncCheck(options = {}, { gh = ghApi, local = localReal } = {}) {
  const { dir = '.', ecosystem = false, json = false } = options;
  const cwd = path.resolve(dir);

  // --- Resolver targets ---
  let modo, objetivo, repoTargets;
  if (ecosystem) {
    const res = resolveProjectsDir(cwd);
    if (res.error) {
      const doc = buildDoc({
        modo: 'ecosystem', objetivo: cwd, estado: 'error',
        resumen: { repos: 0, ok: 0, drift: 0, noVerificables: 0, errores: 1 },
        repos: [],
        error: res.error,
      });
      if (json) { console.log(JSON.stringify(doc)); return 2; }
      salidaHumana(doc);
      return 2;
    }
    modo = 'ecosystem';
    objetivo = res.projects;
    const disc = discoverRepos(res.projects);
    if (disc.error) {
      const doc = buildDoc({
        modo: 'ecosystem', objetivo: res.projects, estado: 'error',
        resumen: { repos: 0, ok: 0, drift: 0, noVerificables: 0, errores: 1 },
        repos: [],
        error: disc.error,
      });
      if (json) { console.log(JSON.stringify(doc)); return 2; }
      salidaHumana(doc);
      return 2;
    }
    repoTargets = disc.repos;
  } else {
    const res = resolveRepoTarget(cwd);
    if (res.error) {
      const doc = buildDoc({
        modo: 'repo', objetivo: cwd, estado: 'error',
        resumen: { repos: 0, ok: 0, drift: 0, noVerificables: 0, errores: 1 },
        repos: [],
        error: res.error,
      });
      if (json) { console.log(JSON.stringify(doc)); return 2; }
      salidaHumana(doc);
      return 2;
    }
    modo = 'repo';
    objetivo = res.root;
    repoTargets = [res.root];
  }

  // --- Analizar repos secuencialmente ---
  const resultados = [];
  let globalEstado = 'ok';
  let nOk = 0, nDrift = 0, nError = 0, nNoVerificables = 0;

  for (const target of repoTargets) {
    const r = await analizarRepo({ cwd: target, ghApi: gh, local });
    nNoVerificables += r._noVerificables;
    if (r.estado === 'error') { nError += 1; globalEstado = 'error'; }
    else if (r.estado === 'drift') { nDrift += 1; if (globalEstado !== 'error') globalEstado = 'drift'; }
    else { nOk += 1; }
    delete r._noVerificables; delete r._esError; delete r._esDrift;
    resultados.push(r);
  }

  const resumen = {
    repos: resultados.length,
    ok: nOk,
    drift: nDrift,
    noVerificables: nNoVerificables,
    errores: nError,
  };

  const topError = globalEstado === 'error'
    ? (resultados.find((r) => r.error)?.error ?? repoError('API_ERROR', 'Uno o más repos fallaron en la auditoría.'))
    : null;

  const doc = buildDoc({ modo, objetivo, repos: resultados, estado: globalEstado, resumen, error: topError });

  if (json) {
    console.log(JSON.stringify(doc));
    const code = globalEstado === 'error' ? 2 : globalEstado === 'drift' ? 1 : 0;
    return code;
  }

  salidaHumana(doc);
  return globalEstado === 'error' ? 2 : globalEstado === 'drift' ? 1 : 0;
}

// ghApi real (default importado perezoso solo cuando se usa syncCheck).
async function ghApi(endpoint, method = 'GET') {
  const { ghApi: real } = await import('../lib/apipush/gh-shell.js');
  return real(endpoint, method);
}
