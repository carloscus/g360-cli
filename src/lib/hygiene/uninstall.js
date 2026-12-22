/**
 * @file src/lib/hygiene/uninstall.js
 * @description Planificación y aplicación de `g360 uninstall <app>` (tipo Revo).
 *
 * - planificarUninstall: 100% lectura (lstat/readFile/readdir; sin mkdir/rename/unlink/rmdir/append).
 * - aplicarUninstall: mueve entradas + manifiesto a cuarentena bajo
 *   <localRoot>/G360/_quarantine/<ts>/<app>/... solo con renameSync (mismo volumen).
 * - Reloj inyectable (opts.nowMs / deps.nowMs) para timestamp y TTL deterministas.
 * - DI de fs y renameSync para tests (EXDEV/EPERM/EBUSY) sin vi.mock('fs').
 *
 * Seguridad (A-10/A-14): revalidación de contención, tipo e identidad antes de cada
 * rename; symlink/junction en origen invalida el plan completo (exit 2, sin writes);
 * fallo en destino aborta el resto de la corrida (DESTINO_INVALIDO, exit 1).
 * Produce cero escrituras en dry-run y nunca crea cuarentena si no hay movimientos.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  nombreError,
  resolveRolePath,
  APP_ROLES,
} from './paths.js';
import {
  leerYValidarManifest,
  rutaManifest,
  resolverOrigenEntrada,
  detectarSolapes,
  isWithinOrEqualCi,
} from './manifest.js';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const COMANDO = 'uninstall';
const SCHEMA_VERSION = 1;
const TTL_DIAS = 30;
const RESERVADA_GLOBAL = 'global-tooling';
const CUARANTENA_DIR = '_quarantine';
const MAX_INTENTOS_TS = 1024;

// Roles cuya acción es protectora: data nunca se quita aunque pida remove/ask.
const ROLES_PROTEGIDOS = new Set(['data']);

// ---------------------------------------------------------------------------
// Helpers de ruta y cuarentena
// ---------------------------------------------------------------------------

/**
 * Raíz local de la app (donde vive el manifiesto y los roles locales).
 * @param {Object} ctx { mode, root }
 * @returns {string|null}
 */
function raizLocalApp(ctx) {
  if (ctx.mode === 'sandbox') {
    if (!ctx.root) return null;
    return path.join(ctx.root, 'local-appdata', 'G360');
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  return path.join(localAppData, 'G360');
}

/**
 * Base de cuarentena: <localRoot>/G360/_quarantine.
 * @param {Object} ctx { mode, root }
 * @returns {string|null}
 */
function baseCuarentena(ctx) {
  const raiz = raizLocalApp(ctx);
  if (!raiz) return null;
  return path.join(raiz, CUARANTENA_DIR);
}

/**
 * Raíz allowlist de G360 para un rol: <roamingRoot>/G360 (config) o
 * <localRoot>/G360 (state/cache/logs/tmp/data). Es la raíz desde la cual se
 * valida la cadena de componentes del origen hasta el destino.
 * @param {Object} ctx { mode, root }
 * @param {string} rol rol de la entrada
 * @returns {string|null}
 */
function raizAllowlistPorRol(ctx, rol) {
  if (ctx.mode === 'sandbox') {
    if (!ctx.root) return null;
    return path.join(ctx.root, rol === 'config' ? 'roaming-appdata' : 'local-appdata', 'G360');
  }
  const env = rol === 'config' ? process.env.APPDATA : process.env.LOCALAPPDATA;
  if (!env) return null;
  return path.join(env, 'G360');
}

/**
 * Reloj inyectable: opts.nowMs o Date.now.
 * @param {Object} opts
 * @returns {number}
 */
function ahoraMs(opts) {
  return typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
}

/**
 * Timestamp UTC YYYYMMDDTHHmmssSSSZ.
 * @param {number} nowMs
 * @returns {string}
 */
function timestampZ(nowMs) {
  const d = new Date(nowMs);
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return (
    d.getUTCFullYear() +
    pad2(d.getUTCMonth() + 1) +
    pad2(d.getUTCDate()) +
    'T' +
    pad2(d.getUTCHours()) +
    pad2(d.getUTCMinutes()) +
    pad2(d.getUTCSeconds()) +
    pad3(d.getUTCMilliseconds()) +
    'Z'
  );
}

/**
 * Timestamp ISO para JSON (reservadoEn).
 * @param {number} nowMs
 * @returns {string}
 */
function isoZ(nowMs) {
  return new Date(nowMs).toISOString();
}

/**
 * Valida el nombre de app antes de cualquier resolución de ruta.
 * Rechaza explícitamente 'global-tooling' (case-insensitive).
 * @param {string} app
 * @returns {{ok:boolean, appNormalizada:string|null, error:{codigo,mensaje}|null}}
 */
function validarApp(app) {
  if (typeof app !== 'string' || app.length === 0) {
    return { ok: false, appNormalizada: null, error: { codigo: 'NOMBRE_INVALIDO', mensaje: `Nombre de app inválido: '${String(app)}'` } };
  }
  const err = nombreError(app);
  if (err) {
    return { ok: false, appNormalizada: null, error: { codigo: err, mensaje: `Nombre de app ${err === 'NOMBRE_RESERVADO' ? 'reservado' : 'inválido'}: '${app}'` } };
  }
  if (String(app).toLowerCase() === RESERVADA_GLOBAL) {
    return { ok: false, appNormalizada: null, error: { codigo: 'NOMBRE_RESERVADO', mensaje: `'${RESERVADA_GLOBAL}' es un nombre reservado; no se puede desinstalar` } };
  }
  return { ok: true, appNormalizada: String(app).toLowerCase(), error: null };
}

/**
 * Lista las carpetas de cuarentena inmediatas de <baseCuarentena>.
 * @param {string} base
 * @param {Object} [deps] { fs }
 * @returns {Array<string>} nombres de carpetas (puede estar vacío)
 */
function listarCuarentena(base, deps = {}) {
  const fsImpl = deps.fs || fs;
  try {
    return fsImpl.readdirSync(base);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    return [];
  }
}

/**
 * Busca si existe alguna carpeta de cuarentena que contenga a la app
 * (directorio <base>/<timestamp>/<app>, case-insensitive).
 * @param {string} base
 * @param {string} app
 * @param {Object} [deps] { fs }
 * @returns {string|null} ruta del directorio de cuarentena de la app, o null
 */
function encontrarCuarentenaApp(base, app, deps = {}) {
  const fsImpl = deps.fs || fs;
  const appLower = String(app).toLowerCase();
  const carpetas = listarCuarentena(base, deps);
  for (const carpeta of carpetas) {
    const dirTs = path.join(base, carpeta);
    let stat;
    try {
      stat = fsImpl.lstatSync(dirTs);
    } catch {
      continue;
    }
    if (!stat || !stat.isDirectory()) continue;
    let hijos;
    try {
      hijos = fsImpl.readdirSync(dirTs);
    } catch {
      continue;
    }
    for (const hijo of hijos) {
      if (String(hijo).toLowerCase() === appLower) {
        return path.join(dirTs, hijo);
      }
    }
  }
  return null;
}

/**
 * Determina si la app ya tiene cuarentena (reintento) o es 1ª ejecución.
 * @param {Object} ctx
 * @param {string} app
 * @param {Object} [deps] { fs }
 * @returns {boolean} true si existe cuarentena previa de la app
 */
function tieneCuarentenaApp(ctx, app, deps = {}) {
  const base = baseCuarentena(ctx);
  if (!base) return false;
  return !!encontrarCuarentenaApp(base, app, deps);
}

/**
 * Calcula el destino indicativo de cuarentena para una entrada (sin crear nada).
 * @param {string} ts
 * @param {string} app
 * @param {Object} entrada {pathRel, role}
 * @param {Object} ctx
 * @returns {string} ruta destino indicativa
 */
function destinoCuarentenaEntrada(ts, app, entrada, ctx) {
  const base = baseCuarentena(ctx);
  // Las entradas resueltas (res) traen .rol; las del manifiesto traen .role. Soportar ambas.
  const role = entrada.rol !== undefined ? entrada.rol : entrada.role;
  const normalizado = String(entrada.pathRel).replace(/\\/g, '/');
  let segmentoRel;
  if (role === 'config' && normalizado === '.') {
    segmentoRel = 'config'; // config '.' -> <app>/config
  } else if (role === 'config') {
    segmentoRel = path.join('config', ...normalizado.split('/'));
  } else {
    segmentoRel = normalizado; // ya empieza con rol (validado)
  }
  return path.join(base, ts, app, segmentoRel);
}

/**
 * Calcula el destino del manifiesto en cuarentena.
 * @param {string} ts
 * @param {string} app
 * @param {Object} ctx
 * @returns {string}
 */
function destinoCuarentenaManifest(ts, app, ctx) {
  const base = baseCuarentena(ctx);
  return path.join(base, ts, app, 'install-manifest.json');
}

// ---------------------------------------------------------------------------
// Acción efectiva
// ---------------------------------------------------------------------------

/**
 * Calcula la acción efectiva y el motivo/hallazgo para una entrada.
 * @param {Object} entrada {role, action, required?}
 * @param {boolean} configRemove autorización --config remove
 * @returns {{accion:'remove'|'keep', hallazgo:{codigo,mensaje}|null, motivo:string}}
 */
function accionEfectiva(entrada, configRemove) {
  const { role, action } = entrada;
  // data siempre protegida
  if (ROLES_PROTEGIDOS.has(role)) {
    if (action === 'remove' || action === 'ask') {
      return { accion: 'keep', hallazgo: { codigo: 'DATA_PROTEGIDA', mensaje: `Rol '${role}' protegido: no se elimina aunque pida '${action}'` }, motivo: 'protegido-por-rol' };
    }
    return { accion: 'keep', hallazgo: null, motivo: 'protegido-por-rol' };
  }
  // config con ask/remove
  if (role === 'config' && (action === 'ask' || action === 'remove')) {
    if (configRemove) {
      return { accion: 'remove', hallazgo: null, motivo: 'config-autorizada' };
    }
    const codigo = action === 'ask' ? 'CONSERVADA_POR_DEFECTO' : 'CONFIG_NO_AUTORIZADA';
    const mensaje = action === 'ask'
      ? `Config conservada por defecto (ask sin --config remove)`
      : `Config conservada: remove sin autorización --config remove`;
    return { accion: 'keep', hallazgo: { codigo, mensaje }, motivo: 'config-no-autorizada' };
  }
  // keep o remove de roles no protegidos no-config
  if (action === 'remove') {
    return { accion: 'remove', hallazgo: null, motivo: 'remove' };
  }
  return { accion: 'keep', hallazgo: null, motivo: 'keep' };
}

// ---------------------------------------------------------------------------
// Resultado global de error
// ---------------------------------------------------------------------------

function errorGlobal(codigo, mensaje, ruta) {
  return { ok: false, error: { codigo, mensaje, ruta }, plan: null, resultado: null };
}

// ---------------------------------------------------------------------------
// Planificación (100% lectura)
// ---------------------------------------------------------------------------

/**
 * Plan de desinstalación solo lectura.
 * @param {string} app
 * @param {Object} ctx { mode, root, app }
 * @param {Object} opts { modo:'dry-run'|'apply', config:'keep'|'remove', nowMs, fs }
 * @returns {{ok:boolean, plan:Object|null, error:{codigo,mensaje,ruta?}|null}}
 */
export function planificarUninstall(app, ctx, opts = {}) {
  const fsImpl = opts.fs || fs;
  const configRemove = opts.config === 'remove';
  const modo = opts.modo || 'dry-run';

  // 0. Validar nombre de app (antes de resolver rutas).
  const valApp = validarApp(app);
  if (!valApp.ok) {
    return errorGlobal(valApp.error.codigo, valApp.error.mensaje, null);
  }
  const appNorm = valApp.appNormalizada;
  // No mutar el objeto ctx del caller; trabajar con una copia que lleve app normalizada.
  ctx = { ...ctx, app: appNorm };

  // 1. Validar componentes de la cadena hasta el manifiesto (<localRoot>/G360 → <app>)
  //    antes de leerlo (no seguir junction). Cualquier symlink/junction ⇒ error global.
  const raizLocal = raizLocalApp(ctx);
  const dirManifest = rutaManifest(appNorm, ctx) ? path.dirname(rutaManifest(appNorm, ctx)) : null;
  if (raizLocal && dirManifest) {
    const compMan = validarComponentesNoSimbolicos(dirManifest, raizLocal, { fs: fsImpl });
    if (!compMan.ok) {
      return { ok: false, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: compMan.error.mensaje, ruta: compMan.error.ruta || dirManifest }, plan: null, resultado: null };
    }
  }

  // 1. Leer y validar manifiesto.
  const man = leerYValidarManifest(appNorm, ctx, { fs: fsImpl });
  if (!man.ok) {
    // manifiesto ausente: criterio A-02 (cuarentena existente ⇒ no-op exit 0)
    if (man.error.codigo === 'MANIFIESTO_AUSENTE') {
      const tieneCuar = tieneCuarentenaApp(ctx, appNorm, { fs: fsImpl });
      if (tieneCuar) {
        return {
          ok: true,
          plan: {
            app: appNorm, modo: 'dry-run', configRemove, entradas: [], manifiesto: { origen: man.error.ruta, destino: null, resultado: 'sin-manifiesto' },
            cuarentena: { base: baseCuarentena(ctx) || null, destino: null, reservada: false, reservadoEn: null, ttlDias: TTL_DIAS, autoBorrado: false },
            resumen: { planificados: 0, movidos: 0, conservados: 0, ausentes: 0, errores: 0 },
            hallazgos: [], errores: [], error: null, estado: 'ok',
          },
          error: null,
        };
      }
      return errorGlobal('MANIFIESTO_AUSENTE', man.error.mensaje, man.error.ruta);
    }
    // manifiesto inválido u otro error de dominio
    return errorGlobal(man.error.codigo, man.error.mensaje, man.error.ruta);
  }

  const manifest = man.manifest;
  const entradasPlan = [];

  // 2. Resolver orígenes de todas las entradas + detectar solapes/duplicados.
  const resueltas = [];
  for (const entrada of manifest.entries) {
    const res = resolverOrigenEntrada(entrada, ctx, { fs: fsImpl });
    if (!res.ok) {
      return errorGlobal(res.error.codigo, res.error.mensaje, res.error.ruta || res.origen);
    }
    resueltas.push(res);
  }
  const solape = detectarSolapes(resueltas);
  if (solape) {
    return errorGlobal(solape.codigo, solape.mensaje, null);
  }

  // ¿Es reintento? (existe cuarentena de la app) → required ausente se tolera.
  const esReintento = tieneCuarentenaApp(ctx, appNorm, { fs: fsImpl });

  // 3. Para cada entrada: validar componentes desde la raíz allowlist (symlink/junction
  //    en <G360>/<app>/<rol>/subpath ⇒ error global SIMBOLICO_RECHAZADO, exit 2, sin writes),
  //    calcular acción efectiva + estado y destino indicativo de cuarentena.
  const tsPlan = timestampZ(ahoraMs(opts));
  for (let i = 0; i < resueltas.length; i++) {
    const res = resueltas[i];
    // R-02/F-01 + R-04: validar TODOS los componentes desde la raíz allowlist del rol
    // hasta el origen (incluido <G360>, <app>, <rol>), no solo debajo del dir de rol.
    const raizRol = raizAllowlistPorRol(ctx, res.rol);
    const comp = validarComponentesNoSimbolicos(res.origen, raizRol, { fs: fsImpl });
    if (!comp.ok) {
      return { ok: false, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: comp.error.mensaje, ruta: comp.error.ruta || res.origen }, plan: null, resultado: null };
    }
    const entrada = manifest.entries[i];
    const { accion, hallazgo, motivo } = accionEfectiva(entrada, configRemove);
    let estado;
    let origenExiste = false;
    try {
      const st = fsImpl.lstatSync(res.origen);
      origenExiste = !!st && !st.isSymbolicLink();
    } catch {
      origenExiste = false;
    }
    if (!origenExiste) {
      estado = 'ausente';
    } else if (accion === 'keep') {
      estado = 'conservado';
    } else {
      estado = 'planificado';
    }
    // required:true ausente ⇒ error solo en 1ª ejecución; reintento tolera ausente.
    if (estado === 'ausente' && entrada.required === true && !esReintento) {
      return errorGlobal('MANIFIESTO_INVALIDO', `Entrada requerida '${res.pathRel}' ausente y no hay cuarentena previa de la app '${appNorm}'`, res.origen);
    }
    // R-01/R-05: destino indicativo en plan (sin crear nada; colisión no reservada).
    const destinoIndicativo = estado === 'planificado' ? destinoCuarentenaEntrada(tsPlan, appNorm, res, ctx) : null;
    const hallazgosItem = hallazgo ? [hallazgo] : [];
    entradasPlan.push({
      path: res.pathRel,
      origen: res.origen,
      role: res.rol,
      accionSolicitada: entrada.action,
      accion,
      resultado: estado,
      destino: destinoIndicativo,
      motivo,
      hallazgos: hallazgosItem,
      entrada,
    });
  }

  // Orden determinista: por rol (config primero) luego path.
  const rolOrden = { config: 0, state: 1, cache: 2, logs: 3, tmp: 4, data: 5 };
  entradasPlan.sort((a, b) => {
    const ra = rolOrden[a.role] ?? 99;
    const rb = rolOrden[b.role] ?? 99;
    if (ra !== rb) return ra - rb;
    return String(a.path).localeCompare(String(b.path));
  });

  const planificados = entradasPlan.filter((e) => e.resultado === 'planificado').length;
  const conservados = entradasPlan.filter((e) => e.resultado === 'conservado').length;
  const ausentes = entradasPlan.filter((e) => e.resultado === 'ausente').length;

  const hallazgos = entradasPlan.flatMap((e) => e.hallazgos).map((h) => ({
    codigo: h.codigo,
    severidad: 'hallazgo',
    mensaje: h.mensaje,
    ruta: null,
    rol: null,
  }));

  const accionesPlan = entradasPlan.map((e) => ({
    path: e.path,
    origen: e.origen,
    role: e.role,
    accionSolicitada: e.accionSolicitada,
    accion: e.accion,
    resultado: e.resultado,
    destino: e.destino || null,
    motivo: e.motivo,
    hallazgos: e.hallazgos || [],
  }));

  const plan = {
    app: appNorm,
    modo,
    configRemove,
    entradas: entradasPlan,
    acciones: accionesPlan,
    manifiesto: {
      origen: rutaManifest(appNorm, ctx),
      destino: null,
      resultado: 'planificado',
    },
    cuarentena: {
      base: baseCuarentena(ctx) || null,
      destino: null,
      reservada: false,
      reservadoEn: null,
      ttlDias: TTL_DIAS,
      autoBorrado: false,
    },
    resumen: { planificados, movidos: 0, conservados, ausentes, errores: 0 },
    hallazgos,
    errores: [],
    error: null,
    estado: hallazgos.length > 0 ? 'hallazgos' : 'ok',
  };

  return { ok: true, plan, error: null };
}

// ---------------------------------------------------------------------------
// Helpers de revalidación (A-10/A-14)
// ---------------------------------------------------------------------------

/**
 * Identidad estable de un stat: fileIndex/ino solo si es número > 0.
 * @param {fs.Stats} st
 * @returns {number|null}
 */
function identidadStat(st) {
  const idx = st && typeof st.win32 !== 'undefined' && st.win32
    ? st.win32.fileIndex
    : st.ino;
  return typeof idx === 'number' && idx > 0 ? idx : null;
}

/**
 * Componente es symlink/junction.
 * @param {fs.Stats} st
 * @returns {boolean}
 */
function esSimbolico(st) {
  return !!st && st.isSymbolicLink();
}

/**
 * Valida que ningún componente de `dir` sea symlink/junction, desde `root` hacia abajo.
 * Usado para la cadena de componentes del origen hasta el manifiesto/app.
 * @param {string} dir ruta a validar componentes
 * @param {string} root raíz allowlist (dir G360 o raíz de app)
 * @param {Object} [deps] { fs }
 * @returns {{ok:boolean, error:{codigo,mensaje,ruta?}|null}}
 */
function validarComponentesNoSimbolicos(dir, root, deps = {}) {
  const fsImpl = deps.fs || fs;
  // W-1 (fail-closed): raiz allowlist nula -> error, no salto.
  if (!root) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: 'Raiz allowlist no disponible para ' + dir, ruta: dir } };
  }
  // R-11: lstat de la raiz allowlist; rechazar si es symlink/junction.
  let stRaiz;
  try {
    stRaiz = fsImpl.lstatSync(root);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      stRaiz = null;
    } else {
      return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: 'No se pudo leer la raiz allowlist ' + root + ': ' + (err && err.message), ruta: root } };
    }
  }
  if (stRaiz && esSimbolico(stRaiz)) {
    return { ok: false, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: 'Raiz allowlist ' + root + ' es symlink/junction', ruta: root } };
  }
  const partes = path.relative(root, dir).split(path.sep).filter(Boolean);
  // W-3: rechazo explícito de traversal '..'.
  if (partes.includes('..')) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: 'Ruta ' + dir + ' queda fuera de la raiz allowlist ' + root, ruta: dir } };
  }
  let acumulado = root;
  for (const parte of partes) {
    acumulado = path.join(acumulado, parte);
    let st;
    try {
      st = fsImpl.lstatSync(acumulado);
    } catch (err) {
      if (err && err.code === 'ENOENT') continue; // componente no existe: no hay symlink que rechazar
      return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `No se pudo leer componente '${acumulado}': ${err && err.message}`, ruta: acumulado } };
    }
    if (esSimbolico(st)) {
      return { ok: false, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: `Componente '${acumulado}' es symlink/junction; se rechaza`, ruta: acumulado } };
    }
  }
  return { ok: true, error: null };
}

/**
 * Revalida un origen antes de moverlo: tipo esperado (archivo/dir), identidad
 * (fileIndex/ino si disponible; si no, tipo+size+mtime) y contención.
 * @param {string} origen
 * @param {string} tipoEsperado 'file'|'dir'
 * @param {Object} referencia {size,mtimeMs} del plan
 * @param {Object} [deps] { fs }
 * @returns {{ok:boolean, error:{codigo,mensaje,ruta?}|null, identidad:number|null}}
 */
function revalidarOrigen(origen, tipoEsperado, referencia, deps = {}) {
  const fsImpl = deps.fs || fs;
  let st;
  try {
    st = fsImpl.lstatSync(origen);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen inexistente '${origen}'`, ruta: origen }, identidad: null };
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `No se pudo leer '${origen}': ${err && err.message}`, ruta: origen }, identidad: null };
  }
  if (esSimbolico(st)) {
    return { ok: false, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: `Origen '${origen}' es symlink/junction`, ruta: origen }, identidad: null };
  }
  const esArchivo = st.isFile();
  const esDirectorio = st.isDirectory();
  if (tipoEsperado === 'file' && !esArchivo) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen '${origen}' no es un archivo regular`, ruta: origen }, identidad: null };
  }
  if (tipoEsperado === 'dir' && !esDirectorio) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen '${origen}' no es un directorio`, ruta: origen }, identidad: null };
  }
  const iden = identidadStat(st);
  // R-09: si hay identidad tanto en la referencia (plan) como en el stat actual,
  // exigir igualdad. Mismatch ⇒ el archivo fue reemplazado entre plan y apply
  // (TOCTOU/swap) ⇒ rechazar el ítem conservando la ruta.
  if (iden !== null && referencia && referencia.identidad !== null && iden !== referencia.identidad) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen '${origen}' cambió de identidad entre plan y apply (TOCTOU)`, ruta: origen }, identidad: iden };
  }
  if (iden !== null) {
    return { ok: true, error: null, identidad: iden };
  }
  // Degradación Node 18 / sin fileIndex: revalidar tipo+size+mtime (patrón applySweep).
  if (referencia && (st.size !== referencia.size || st.mtimeMs !== referencia.mtimeMs)) {
    return { ok: false, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen '${origen}' cambió entre plan y apply (TOCTOU)`, ruta: origen }, identidad: null };
  }
  return { ok: true, error: null, identidad: null };
}

/**
 * F-03: valida que ningún componente EXISTENTE de la ruta destino sea
 * symlink/junction, recorriendo desde la raíz allowlist local (<localRoot>/G360)
 * hasta el destino. No hay early-return por ENOENT del padre: solo se detiene el
 * descenso en el primer componente inexistente, habiendo validado los anteriores.
 * @param {string} destino ruta destino
 * @param {string} rootAllowlistLocal raíz allowlist local (<localRoot>/G360)
 * @param {Object} [deps] { fs }
 * @returns {{ok:boolean, error:{codigo,mensaje,ruta?}|null}}
 */
function validarDestinoNoSimbolico(destino, rootAllowlistLocal, deps = {}) {
  const fsImpl = deps.fs || fs;
  if (!rootAllowlistLocal) return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Raíz allowlist local no disponible para '${destino}'`, ruta: destino } };
  // R-11: validar la raíz G360 misma no sea symlink/junction antes de confiar en ella.
  // Si la raíz aún no existe, no hay nada que rechazar (se creará después).
  let stRaiz;
  let raizExiste = true;
  try {
    stRaiz = fsImpl.lstatSync(rootAllowlistLocal);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      raizExiste = false;
      stRaiz = null;
    } else {
      return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `No se pudo leer la raíz allowlist '${rootAllowlistLocal}': ${err && err.message}`, ruta: rootAllowlistLocal } };
    }
  }
  if (raizExiste && esSimbolico(stRaiz)) {
    return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Raíz allowlist '${rootAllowlistLocal}' es symlink/junction`, ruta: rootAllowlistLocal } };
  }
  let partes;
  try {
    partes = path.relative(rootAllowlistLocal, destino).split(path.sep).filter(Boolean);
  } catch {
    return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Destino '${destino}' fuera de la raíz allowlist '${rootAllowlistLocal}'`, ruta: destino } };
  }
  // Si el destino queda fuera de la root allowlist (rel con '..') ⇒ inválido.
  if (partes.some((p) => p === '..')) return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Destino '${destino}' queda fuera de la raíz allowlist '${rootAllowlistLocal}'`, ruta: destino } };
  let acumulado = rootAllowlistLocal;
  for (const parte of partes.filter(Boolean)) {
    if (parte.includes(':') && parte.length <= 2) continue; // letra de unidad
    acumulado = path.join(acumulado, parte);
    let st;
    try {
      st = fsImpl.lstatSync(acumulado);
    } catch {
      break; // no existe más allá: parar
    }
    if (esSimbolico(st)) {
      return { ok: false, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Componente destino '${acumulado}' es symlink/junction`, ruta: acumulado } };
    }
  }
  return { ok: true, error: null };
}

// ---------------------------------------------------------------------------
// Reserva de cuarentena (A-09)
// ---------------------------------------------------------------------------

/**
 * Crea la base de cuarentena y reserva un directorio <ts> (o <ts>-N).
 * Solo se llama en apply y solo si hay movimientos.
 * @param {Object} ctx
 * @param {Object} opts { nowMs, fs }
 * @param {string} ts
 * @returns {{ok:boolean, dirReservado:string|null, reservadoEn:string|null, error:{codigo,mensaje}|null}}
 */
function reservarCuarentena(ctx, opts, ts) {
  const fsImpl = opts.fs || fs;
  const raizLocal = raizLocalApp(ctx);
  if (!raizLocal) {
    return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: 'Raíz local no disponible para cuarentena' } };
  }
  const base = baseCuarentena(ctx);
  // F-03: validar componentes existentes desde raizLocal hasta base (_quarantine)
  // antes de crear nada. Un junction en raizLocal/_quarantine ⇒ DESTINO_INVALIDO.
  const valBase = validarDestinoNoSimbolico(base, raizLocal, { fs: fsImpl });
  if (!valBase.ok) {
    return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'DESTINO_INVALIDO', mensaje: valBase.error.mensaje, ruta: valBase.error.ruta || base } };
  }
  // asegurar raizLocal (G360) existe, sin recursive sobre ancestros no validados
  try {
    fsImpl.mkdirSync(raizLocal, { recursive: false });
  } catch (err) {
    if (err && err.code !== 'EEXIST') {
      return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo crear '${raizLocal}': ${err && err.message}` } };
    }
  }
  // crear _quarantine no-recursive (padre raizLocal ya existe/validado)
  try {
    fsImpl.mkdirSync(base, { recursive: false });
  } catch (err) {
    if (err && err.code !== 'EEXIST') {
      return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo crear base de cuarentena '${base}': ${err && err.message}` } };
    }
  }
  // revalidar _quarantine tras crear: no debe ser symlink/junction
  let stBase;
  try {
    stBase = fsImpl.lstatSync(base);
  } catch (err) {
    return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo leer la base de cuarentena '${base}': ${err && err.message}` } };
  }
  if (esSimbolico(stBase)) {
    return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'DESTINO_INVALIDO', mensaje: `Base de cuarentena '${base}' es symlink/junction`, ruta: base } };
  }
  const reservadoEn = isoZ(opts.nowMs);
  let candidato = path.join(base, ts);
  let sufijo = 0;
  while (sufijo <= MAX_INTENTOS_TS) {
    const dir = sufijo === 0 ? candidato : path.join(base, `${ts}-${sufijo}`);
    try {
      fsImpl.mkdirSync(dir, { recursive: false });
      return { ok: true, dirReservado: dir, reservadoEn, error: null };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        sufijo += 1;
        continue;
      }
      return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo reservar cuarentena '${dir}': ${err && err.message}` } };
    }
  }
  return { ok: false, dirReservado: null, reservadoEn: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo reservar cuarentena tras ${MAX_INTENTOS_TS} intentos` } };
}

// ---------------------------------------------------------------------------
// Aplicación (movimiento real)
// ---------------------------------------------------------------------------

/**
 * Ejecuta la desinstalación con movimiento a cuarentena.
 * @param {string} app
 * @param {Object} ctx { mode, root, app }
 * @param {Object} opts { modo:'apply', config:'keep'|'remove', nowMs, fs, renameSync }
 * @returns {{ok:boolean, resultado:Object|null, error:{codigo,mensaje,ruta?}|null}}
 */
export function aplicarUninstall(app, ctx, opts = {}) {
  const fsImpl = opts.fs || fs;
  const renameSync = opts.renameSync || fsImpl.renameSync.bind(fsImpl);
  const configRemove = opts.config === 'remove';
  const modo = opts.modo || 'apply';
  const nowMs = ahoraMs(opts);
  const ts = timestampZ(nowMs);
  const raizLocal = raizLocalApp(ctx);

  // 0. Validar nombre de app.
  const valApp = validarApp(app);
  if (!valApp.ok) {
    return { ok: false, resultado: null, error: valApp.error };
  }
  const appNorm = valApp.appNormalizada;
  // No mutar el objeto ctx del caller; trabajar con una copia que lleve app normalizada.
  ctx = { ...ctx, app: appNorm };

  // 1. Leer y validar manifiesto.
  const man = leerYValidarManifest(appNorm, ctx, { fs: fsImpl });
  if (!man.ok) {
    if (man.error.codigo === 'MANIFIESTO_AUSENTE') {
      const tieneCuar = tieneCuarentenaApp(ctx, appNorm, { fs: fsImpl });
      if (tieneCuar) {
        return {
          ok: true,
          resultado: {
            app: appNorm, modo: 'apply', configRemove,
            entradas: [], manifiesto: { origen: man.error.ruta, destino: null, resultado: 'sin-manifiesto' },
            cuarentena: { base: baseCuarentena(ctx) || null, destino: null, reservada: false, reservadoEn: null, ttlDias: TTL_DIAS, autoBorrado: false },
            resumen: { planificados: 0, movidos: 0, conservados: 0, ausentes: 0, errores: 0 },
            hallazgos: [], errores: [], error: null, estado: 'ok',
          },
          error: null,
        };
      }
      return { ok: false, resultado: null, error: man.error };
    }
    return { ok: false, resultado: null, error: man.error };
  }

  const manifest = man.manifest;
  const manifestPath = rutaManifest(appNorm, ctx);

  // 2. Resolver orígenes + detectar solapes.
  const resueltas = [];
  for (const entrada of manifest.entries) {
    const res = resolverOrigenEntrada(entrada, ctx, { fs: fsImpl });
    if (!res.ok) {
      return { ok: false, resultado: null, error: res.error };
    }
    resueltas.push(res);
  }
  const solape = detectarSolapes(resueltas);
  if (solape) {
    return { ok: false, resultado: null, error: solape };
  }

  // 3. Revalidación inicial: componentes de cada origen desde la raíz allowlist del rol
  //    (config -> <roaming>/G360, resto -> <local>/G360). Cualquier symlink/junction
  //    invalida plan completo (exit 2, sin writes).
  for (const res of resueltas) {
    const raizRol = raizAllowlistPorRol(ctx, res.rol);
    const comp = validarComponentesNoSimbolicos(res.origen, raizRol, { fs: fsImpl });
    if (!comp.ok) {
      return { ok: false, resultado: null, error: comp.error };
    }
  }
  // manifiesto: validar componentes desde la raíz allowlist local (<local>/G360) hasta
  // el manifiesto. Un symlink/junction en <app> o <app>/cache invalida el plan completo.
  if (raizLocal && manifestPath) {
    const compMan = validarComponentesNoSimbolicos(path.dirname(manifestPath), raizLocal, { fs: fsImpl });
    if (!compMan.ok) {
      return { ok: false, resultado: null, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: compMan.error.mensaje, ruta: compMan.error.ruta || manifestPath } };
    }
  }

  // 4. Calcular acciones efectivas y estados (ausente/conservado/planificado).
  const esReintento = tieneCuarentenaApp(ctx, appNorm, { fs: fsImpl });
  const entradas = [];
  let hayMovimientos = false;
  for (let i = 0; i < resueltas.length; i++) {
    const res = resueltas[i];
    const entrada = manifest.entries[i];
    const { accion, hallazgo, motivo } = accionEfectiva(entrada, configRemove);
    let estado;
    let origenExiste = false;
    let tipoEsperado = null;
    let referencia = null;
    try {
      const st = fsImpl.lstatSync(res.origen);
      origenExiste = !!st && !st.isSymbolicLink();
      if (origenExiste) {
        tipoEsperado = st.isDirectory() ? 'dir' : 'file';
        referencia = { size: st.size, mtimeMs: st.mtimeMs, identidad: identidadStat(st) };
      }
    } catch {
      origenExiste = false;
    }
    if (!origenExiste) {
      estado = 'ausente';
    } else if (accion === 'keep') {
      estado = 'conservado';
    } else {
      estado = 'planificado';
      hayMovimientos = true;
    }
    if (estado === 'ausente' && entrada.required === true && !esReintento) {
      return { ok: false, resultado: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entrada requerida '${res.pathRel}' ausente y no hay cuarentena previa de la app '${appNorm}'`, ruta: res.origen } };
    }
    const item = {
      path: res.pathRel,
      origen: res.origen,
      role: res.rol,
      accionSolicitada: entrada.action,
      accion,
      resultado: estado,
      destino: null,
      motivo,
      hallazgos: hallazgo ? [{ codigo: hallazgo.codigo, mensaje: hallazgo.mensaje }] : [],
      referencia,
      tipoEsperado,
    };
    entradas.push(item);
    if (estado === 'planificado') {
      item.destino = destinoCuarentenaEntrada(ts, appNorm, res, ctx);
    }
  }

  // orden determinista
  const rolOrden = { config: 0, state: 1, cache: 2, logs: 3, tmp: 4, data: 5 };
  entradas.sort((a, b) => {
    const ra = rolOrden[a.role] ?? 99;
    const rb = rolOrden[b.role] ?? 99;
    if (ra !== rb) return ra - rb;
    return String(a.path).localeCompare(String(b.path));
  });

  // 5. Reservar cuarentena solo si hay movimientos.
  let dirReservado = null;
  let reservadoEn = null;
  let cuarentenaReservada = false;
  if (hayMovimientos) {
    const reserva = reservarCuarentena(ctx, opts, ts);
    if (!reserva.ok) {
      return { ok: false, resultado: null, error: reserva.error };
    }
    dirReservado = reserva.dirReservado;
    reservadoEn = reserva.reservadoEn;
    cuarentenaReservada = true;
    // crear <app> y subdirs bajo el dir reservado (recursive)
    const appQ = path.join(dirReservado, appNorm);
    try {
      fsImpl.mkdirSync(appQ, { recursive: true });
    } catch (err) {
      return { ok: false, resultado: null, error: { codigo: 'CUARANTENA_NO_DISPONIBLE', mensaje: `No se pudo crear directorio de app en cuarentena '${appQ}': ${err && err.message}` } };
    }
  }

  // 6. Mover entradas planificadas (rename). Fallo de un ítem ⇒ error ítem, continuar.
  const erroresItems = [];
  let movidos = 0;
  let conservados = 0;
  let ausentes = 0;
  let destinoInvalidoGlobal = false;

  for (const item of entradas) {
    if (item.resultado === 'ausente') { ausentes += 1; continue; }
    if (item.resultado === 'conservado') { conservados += 1; continue; }
    // planificado: mover
    // revalidar origen justo antes del rename (tipo + identidad / tipo+size+mtime)
    const reval = revalidarOrigen(item.origen, item.tipoEsperado, item.referencia, { fs: fsImpl });
    if (!reval.ok) {
      erroresItems.push({ ruta: item.origen, error: reval.error });
      item.resultado = 'error';
      continue;
    }
    // revalidar contención del origen (lexical) de nuevo
    const dirRol = resolveRolePath({ mode: ctx.mode, root: ctx.root, app: ctx.app, rol: item.role });
    if (!isWithinOrEqualCi(dirRol || item.origen, item.origen)) {
      erroresItems.push({ ruta: item.origen, error: { codigo: 'RUTA_INVALIDA', mensaje: `Origen '${item.origen}' fuera de contención`, ruta: item.origen } });
      item.resultado = 'error';
      continue;
    }
    // revalidar destino: ningún componente existente sea symlink/junction
    const destVal = validarDestinoNoSimbolico(item.destino, raizLocal, { fs: fsImpl });
    if (!destVal.ok) {
      // fallo de revalidación del DESTINO ⇒ abortar resto de la corrida
      destinoInvalidoGlobal = true;
      erroresItems.push({ ruta: item.destino, error: destVal.error });
      item.resultado = 'error';
      // las entradas restantes se marcan DESTINO_INVALIDO
      for (const restante of entradas) {
        if (restante === item) continue;
        if (restante.resultado === 'planificado') {
          restante.resultado = 'error';
          restante.destino = null;
        }
      }
      break;
    }
    // F-01/R-02: revalidar componentes del origen desde la raíz allowlist del rol
    // justo antes del rename (junction sobrevenido en <app> o <app>/<rol>).
    const compOrigen = validarComponentesNoSimbolicos(item.origen, raizAllowlistPorRol(ctx, item.role), { fs: fsImpl });
    if (!compOrigen.ok) {
      erroresItems.push({ ruta: item.origen, error: compOrigen.error });
      item.resultado = 'error';
      continue;
    }
    // asegurar directorio padre del destino
    const dirPadre = path.dirname(item.destino);
    try {
      fsImpl.mkdirSync(dirPadre, { recursive: true });
    } catch (err) {
      erroresItems.push({ ruta: item.origen, error: { codigo: 'MOVIMIENTO_FALLIDO', mensaje: `No se pudo crear directorio destino '${dirPadre}': ${err && err.message}`, ruta: item.origen } });
      item.resultado = 'error';
      continue;
    }
    // renameSync (mismo volumen)
    try {
      renameSync(item.origen, item.destino);
      movidos += 1;
      item.resultado = 'movido';
    } catch (err) {
      erroresItems.push({ ruta: item.origen, error: { codigo: 'MOVIMIENTO_FALLIDO', mensaje: `No se pudo mover '${item.origen}' a '${item.destino}': ${err && err.message} (${err && err.code})`, ruta: item.origen } });
      item.resultado = 'error';
    }
  }

  // Si destino invalido global, abortar: manifiesto queda en origen, exit 1.
  if (destinoInvalidoGlobal) {
    const estado = 'error';
    const planificados = movidos + erroresItems.length;
    const resultado = construirResultado(
      appNorm, modo, configRemove, planificados, entradas, manifestPath, null, 'conservado',
      baseCuarentena(ctx), null, false, null, movidos, conservados, ausentes, erroresItems.length, estado,
    );
    return { ok: false, resultado, error: { codigo: 'DESTINO_INVALIDO', mensaje: 'Revalidación de destino falló; se abortó el resto de la corrida. El manifiesto queda en origen.', ruta: null } };
  }

  // 7. Manifiesto como ítem implícito: mover solo si todas las entradas terminaron OK.
  let manifiestoResultado = 'ausente';
  let manifiestoDestino = null;
  let manifiestoMovido = false;
  const hayErrores = erroresItems.length > 0 || entradas.some((e) => e.resultado === 'error');
  const todasOK = entradas.every((e) => e.resultado === 'movido' || e.resultado === 'conservado' || e.resultado === 'ausente');

  if (todasOK && !hayErrores) {
    if (!hayMovimientos) {
      // R-05: sin movimientos (entries all keep/ausente) ⇒ sin cuarentena,
      // manifiesto queda en origen, manifiesto.resultado = 'conservado'.
      manifiestoResultado = 'conservado';
    } else {
      // mover manifiesto a <q>/<app>/install-manifest.json
      const dirAppQ = dirReservado ? path.join(dirReservado, appNorm) : null;
      manifiestoDestino = dirAppQ ? path.join(dirAppQ, 'install-manifest.json') : null;
      if (manifiestoDestino) {
        try {
          const dirPadre = path.dirname(manifiestoDestino);
          fsImpl.mkdirSync(dirPadre, { recursive: true });
          renameSync(manifestPath, manifiestoDestino);
          manifiestoMovido = true;
          manifiestoResultado = 'movido';
        } catch (err) {
          manifiestoResultado = 'error';
          erroresItems.push({ ruta: manifestPath, error: { codigo: 'MANIFIESTO_NO_MOVIDO', mensaje: `No se pudo mover el manifiesto a '${manifiestoDestino}': ${err && err.message} (${err && err.code})`, ruta: manifestPath } });
        }
      }
    }
  } else if (hayErrores) {
    manifiestoResultado = 'conservado-parcial';
  }
  // Rama 'else' inalcanzable eliminada (R-05): si !todasOK entonces hayErrores.
  // Recalcular tras el bloque del manifiesto (puede haber agregado MANIFIESTO_NO_MOVIDO a erroresItems).
  const hayErroresFinal = erroresItems.length > 0 || entradas.some((e) => e.resultado === 'error');

  // 8. Construir resultado final.
  const estado = hayErroresFinal ? 'error' : (entradas.some((e) => e.hallazgos && e.hallazgos.length > 0) ? 'hallazgos' : 'ok');
  // R-05: cuarentena.destino = <q>/<ts>/<app> (directorio de la app en cuarentena), no <q>/<ts>.
  const cuarentenaDestino = manifiestoDestino ? path.dirname(manifiestoDestino) : null;
  const reservadoEnIso = cuarentenaReservada ? isoZ(nowMs) : null;
  // R-06: el fallo del manifiesto suma al array errores[] y a resumen.errores.
  const erroresAdicionales = [];
  if (manifiestoResultado === 'error') {
    const errMan = erroresItems.find((e) => e.ruta === manifestPath);
    if (errMan) {
      erroresAdicionales.push({
        codigo: errMan.error.codigo,
        mensaje: errMan.error.mensaje,
        ruta: errMan.error.ruta || manifestPath,
        rol: null,
      });
    }
  }
  const planificados = movidos + erroresItems.length;
  const resultado = construirResultado(
    appNorm, modo, configRemove, planificados, entradas, manifestPath, manifiestoDestino,
    manifiestoResultado, baseCuarentena(ctx), cuarentenaDestino,
    cuarentenaReservada, reservadoEnIso, movidos, conservados, ausentes, erroresItems.length, estado, erroresAdicionales,
  );
  const errorGlobal = hayErroresFinal
    ? { codigo: 'MOVIMIENTO_FALLIDO', mensaje: `${erroresItems.length} ítem(es) no se pudo(s) mover`, ruta: null }
    : null;
  return { ok: !hayErroresFinal, resultado, error: errorGlobal };
}

/**
 * Construye el objeto de resultado unificado (plan o apply).
 * @param {number} planificados entradas con acción remove y origen existente al planificar (entradas que se intentaron mover; en apply = movidos + erroresItems)
 * @param {Array} [erroresAdicionales] errores fuera de entradas (p.ej. fallo del manifiesto)
 * @returns {Object}
 */
function construirResultado(app, modo, configRemove, planificados, entradas, manifestOrigen, manifiestoDestino, manifiestoResultado, cuarentenaBase, cuarentenaDestino, cuarentenaReservada, reservadoEn, movidos, conservados, ausentes, errores, estado, erroresAdicionales = []) {
  const acciones = entradas.map((e) => ({
    path: e.path,
    origen: e.origen,
    role: e.role,
    accionSolicitada: e.accionSolicitada,
    accion: e.accion,
    resultado: e.resultado,
    destino: e.destino || null,
    motivo: e.motivo,
    hallazgos: e.hallazgos || [],
  }));
  const hallazgos = entradas.flatMap((e) => (e.hallazgos || []).map((h) => ({
    codigo: h.codigo,
    severidad: 'hallazgo',
    mensaje: h.mensaje,
    ruta: e.origen,
    rol: e.role,
  })));
  const erroresDetalle = entradas
    .filter((e) => e.resultado === 'error')
    .map((e) => ({ codigo: 'MOVIMIENTO_FALLIDO', mensaje: `No se pudo mover '${e.path}'`, ruta: e.origen, rol: e.role }))
    .concat(erroresAdicionales);

  // R-06: planificados se recibe por parámetro (en apply = movidos + erroresItems;
  // en dry-run se computa en el plan como entradas resultado 'planificado').
  // errores = contador pasado (ítems + fallo manifiesto).

  return {
    app,
    modo,
    configRemove,
    acciones,
    manifiesto: {
      origen: manifestOrigen,
      destino: manifiestoDestino || null,
      resultado: manifiestoResultado,
    },
    cuarentena: {
      base: cuarentenaBase || null,
      destino: cuarentenaDestino || null,
      reservada: !!cuarentenaReservada,
      reservadoEn: reservadoEn || null,
      ttlDias: TTL_DIAS,
      autoBorrado: false,
    },
    resumen: { planificados, movidos, conservados, ausentes, errores },
    hallazgos,
    errores: erroresDetalle,
    error: null,
    estado,
  };
}

export { TTL_DIAS, COMANDO, SCHEMA_VERSION };

