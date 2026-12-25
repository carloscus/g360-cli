/**
 * @file src/lib/workspace-bootstrap.js
 * @description Core de `g360 workspace bootstrap` (Q-028b, Nivel B, M).
 *
 * Clona repositorios de un catálogo explícito (<dir>/workspace.catalog.json)
 * bajo <dir>/projects/<name>. Nunca modifica workspace.json v1. Todo el
 * plano se valida antes de escribir/clonar nada. Sin red en tests (runner
 * inyectable). La lib no escribe a consola ni llama process.exit: devuelve
 * una API estructurada { status, entries, summary, exitCode, warnings }.
 *
 * Resoluciones adversarias aplicadas: ADV-101..124.
 * Guardian pre-vuelo: catálogo explícito, git/node duros (exit 2),
 * gh/python/opencode/herdr solo avisos, nunca destruir repo existente.
 */

import fs from 'fs-extra';
import fsNative from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { autonomyAuditor } from './autonomy-auditor.js';
import {
  validateWorkspaceManifest,
  WORKSPACE_MANIFEST_NAME,
  WORKSPACE_MANIFEST_VERSION,
} from './workspace-manifest.js';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

/** Nombre explícito del catálogo (no es workspace.json v1). */
export const WORKSPACE_CATALOG_NAME = 'workspace.catalog.json';

/** Tamaño máximo del catálogo: 256 KB (ADV-120). */
export const WORKSPACE_CATALOG_MAX_BYTES = 256 * 1024;

/** Máximo de repos en el catálogo (ADV-120). */
export const WORKSPACE_CATALOG_MAX_REPOS = 200;

/** Directorio fijo donde se clonan los repos: <dir>/projects/<name> (ADV-111). */
export const PROJECTS_DIR_REL = 'projects';

/** Versión del catálogo (campo `version`, spec {version:1, repos:[...]}). */
export const WORKSPACE_CATALOG_VERSION = 1;

/** Nombres reservados de Windows (ADV-112). */
export const WINDOWS_RESERVED_NAMES = [
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
];

/** Patrón kebab-case para el nombre del proyecto. */
export const PROJECT_NAME_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

/** Timeout de clone (ms) — ADV-101. */
export const CLONE_TIMEOUT_MS = 120 * 1000;

/** Timeout de detección de herramientas (ms). */
export const TOOL_TIMEOUT_MS = 5 * 1000;

/**
 * Variables de entorno mínimas para cualquier proceso hijo (ADV-102: no
 * heredar GIT_*, credenciales ni configuración del agente). `PATHEXT` y
 * `SystemDrive` se incluyen para resolver ejecutables en Windows.
 */
const MINIMAL_ENV_KEEP = [
  'PATH', 'PATHEXT', 'HOME', 'SystemRoot', 'SystemDrive', 'TEMP', 'TMP',
  'USERPROFILE', 'COMSPEC', 'APPDATA', 'LOCALAPPDATA',
];

// ---------------------------------------------------------------------------
// Helpers de entorno y procesos (sin console ni process.exit en la lib)
// ---------------------------------------------------------------------------

/**
 * Construye un entorno mínimo: solo variables seguras de `process.env`, sin
 * heredar `GIT_*` ni el resto del entorno del llamador (ADV-102).
 * @returns {Object}
 */
function minimalEnv() {
  const env = {};
  for (const key of MINIMAL_ENV_KEEP) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/**
 * Entorno reducido para procesos git: solo variables seguras, sin GIT_*
 * heredadas (ADV-102). `protocol.file.allow=never` y `core.hooksPath=` se
 * inyectan vía variables de config de git para no depender de flags `-c`.
 * @returns {Object}
 */
function gitEnv() {
  const env = minimalEnv();
  // Forzar git no interactivo (ADV-101).
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_ASKPASS = 'echo';
  env.SSH_ASKPASS = 'echo';
  env.GIT_SSH_COMMAND = 'ssh -oBatchMode=yes';
  // Ignorar config de sistema y global del host: solo la config inyectada
  // abajo manda. GIT_CONFIG_GLOBAL apunta a un archivo inexistente (portable
  // Windows/POSIX) para que git lo trate como vacío.
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = path.join(os.tmpdir(), 'g360-no-gitconfig');
  // Config inyectada por entorno (evita flags -c en el allowlist exacto).
  env.GIT_CONFIG_COUNT = '2';
  env.GIT_CONFIG_KEY_0 = 'protocol.file.allow';
  env.GIT_CONFIG_VALUE_0 = 'never';
  env.GIT_CONFIG_KEY_1 = 'core.hooksPath';
  // Ruta inexistente (no string vacío) para deshabilitar hooks sin ambigüedad.
  env.GIT_CONFIG_VALUE_1 = path.join(os.tmpdir(), 'g360-no-hooks');
  return env;
}

/**
 * Mata el árbol de procesos del hijo para no dejar `ssh`/hooks huérfanos:
 * en Windows usa `taskkill /T /F /PID` (termina descendientes); en POSIX el
 * hijo se lanza con `detached` y se mata su grupo con `process.kill(-pid)`.
 * Si el mecanismo falla, cae a `child.kill()`.
 * @param {import('node:child_process').ChildProcess} child
 */
function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
        env: minimalEnv(),
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try {
          child.kill();
        } catch {
          // El proceso ya terminó; nada que matar.
        }
      });
      return;
    } catch {
      // cae al kill simple de abajo
    }
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // cae al kill simple de abajo
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // El proceso ya terminó; nada que matar.
  }
}

/**
 * Ejecuta un proceso capturando stdout/stderr con timeout propio. Siempre
 * `shell:false`, `windowsHide:true` y `cwd` explícito. Al vencer el timeout
 * mata el árbol completo de procesos (ver `killProcessTree`).
 * @param {string} cmd
 * @param {string[]} args
 * @param {Object} opts
 * @param {string} opts.cwd
 * @param {Object} [opts.env]
 * @param {number} opts.timeoutMs
 * @returns {Promise<{code:number, stdout:string, stderr:string}>}
 */
function spawnCapture(cmd, args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        // En POSIX, grupo propio para poder matar el árbol con -pid.
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({ code: 2, stdout: '', stderr: err.message });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => finish({ code: 2, stdout, stderr: err.message }));
    child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }));

    timer = setTimeout(() => {
      killProcessTree(child);
      finish({
        code: 2,
        stdout,
        stderr: `comando "${cmd}" superó el timeout de ${timeoutMs / 1000}s`,
      });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/**
 * Allowlist exacta de argumentos git (ADV-118). Solo se permiten:
 *  - `--version`
 *  - `rev-parse --show-toplevel`
 *  - `config --get remote.origin.url`
 *  - `clone <url> <dest>`
 * @param {string[]} args
 * @returns {boolean}
 */
export function isAllowedGitArgs(args) {
  if (!Array.isArray(args) || args.length === 0) return false;
  if (!args.every((a) => typeof a === 'string' && a.length > 0 && !a.includes('\0'))) {
    return false;
  }
  if (args.length === 1 && args[0] === '--version') return true;
  if (args.length === 2 && args[0] === 'rev-parse' && args[1] === '--show-toplevel') return true;
  if (args.length === 3 && args[0] === 'config' && args[1] === '--get' && args[2] === 'remote.origin.url') {
    return true;
  }
  if (args.length === 3 && args[0] === 'clone') {
    const [, url, dest] = args;
    if (url.startsWith('-') || dest.startsWith('-')) return false;
    return validateRepoUrl(url) === null;
  }
  return false;
}

/**
 * Ejecuta git con allowlist exacta y entorno reducido.
 * @param {string[]} args
 * @param {Object} [opts]
 * @param {string} [opts.cwd]
 * @returns {Promise<{code:number, stdout:string, stderr:string}>}
 */
export async function gitSpawn(args, opts = {}) {
  if (!isAllowedGitArgs(args)) {
    throw new Error(`Comando git no permitido en allowlist: "${(args || []).join(' ')}"`);
  }
  return spawnCapture('git', args, {
    cwd: opts.cwd || process.cwd(),
    env: gitEnv(),
    timeoutMs: CLONE_TIMEOUT_MS,
  });
}

/** Runner git por defecto (inyectable en tests). */
async function defaultGitRunner(args, opts = {}) {
  return gitSpawn(args, opts);
}

function gitGetOrigin(repoDir, runGit) {
  return runGit(['config', '--get', 'remote.origin.url'], { cwd: repoDir });
}

function gitShowToplevel(repoDir, runGit) {
  return runGit(['rev-parse', '--show-toplevel'], { cwd: repoDir });
}

// ---------------------------------------------------------------------------
// URLs: validación estricta y normalización de identidad
// ---------------------------------------------------------------------------

/**
 * Sanitiza una URL para impresión: elimina userinfo (`user[:pass]@`) tanto de
 * URLs con esquema `://` como de scp-style sin `://` (ADV-121).
 * Si `new URL` falla (espacios, host inválido), se sanitiza por regex abajo.
 * @param {string} url
 * @returns {string}
 */
function sanitizeUrlForPrint(url) {
  const raw = String(url);
  // Solo `new URL` si hay `://`: sin eso, `git:secret@host:repo` se parsea como
  // URL opaca `git:...` y dejaría las credenciales intactas en el mensaje.
  if (raw.includes('://')) {
    try {
      const u = new URL(raw);
      u.username = '';
      u.password = '';
      return u.toString();
    } catch {
      // URL inválida (espacios, nulos, prefijo `-`, etc.): se sanitiza por regex.
    }
    // URL con esquema pero inválida para `new URL` (p. ej. password con
    // espacios): se redacta todo el userinfo entre `://` y el último `@`
    // anterior a la ruta/host.
    if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw)) {
      return sanitizeTextForPrint(
        raw.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/]*@/, '$1')
      );
    }
    return sanitizeTextForPrint(raw);
  }
  // scp-style sin `://`: `userinfo@host[:ruta]`. El userinfo puede contener
  // espacios o `@` (password), así que se redacta todo hasta el último `@`
  // que precede a un host.
  const scpRedacted = raw.replace(/^.+@(?=[A-Za-z0-9.-]+(?:[:/]|$))/s, '');
  return sanitizeTextForPrint(scpRedacted);
}

/**
 * Sanitiza texto libre para impresión: recorta userinfo de cualquier URL
 * `esquema://userinfo@host` o scp-style `user[:pass]@host:ruta` que aparezca
 * dentro del texto, incluso si el password contiene `@` o el user se llama
 * `git`/`ssh`/`ftp`.
 * @param {string} text
 * @returns {string}
 */
function sanitizeTextForPrint(text) {
  return String(text)
    .replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/\s@]+@/g, '$1')
    .replace(/(^|[\s"'(\[])([^\s/]+)@(?=[A-Za-z0-9.-]+[:/])/g, '$1');
}

/**
 * Valida las condiciones sintácticas previas al esquema (ADV-104).
 * @param {string} url
 * @returns {string|null}
 */
function validateRepoUrlBasics(url) {
  const safe = sanitizeUrlForPrint(url);
  if (typeof url !== 'string') {
    return 'URL de repositorio inválida (debe ser string).';
  }
  if (url.trim() === '') {
    return 'URL de repositorio vacía.';
  }
  if (url !== url.trim()) {
    return `URL rechazada: "${safe}" tiene espacios al inicio o al final.`;
  }
  if (/\s/.test(url)) {
    return `URL rechazada: "${safe}" contiene espacios.`;
  }
  if (url.includes('\0')) {
    return `URL rechazada: "${safe}" contiene caracteres nulos.`;
  }
  if (url.includes('::')) {
    return `URL rechazada: "${safe}" contiene "::" (protocolo extendido no permitido).`;
  }
  if (url.startsWith('-')) {
    return `URL rechazada: "${safe}" parece una opción de git, no una URL.`;
  }
  // Ruta local Windows: letra sola + `:\` o `:/` (ADV-104).
  if (/^[A-Za-z]:[\\/]/.test(url)) {
    return `URL rechazada: "${safe}" parece una ruta de archivo local de Windows, no una URL remota.`;
  }
  // Rutas locales POSIX/relativas o cualquier letra+dos puntos sin esquema.
  if (/^[A-Za-z]:/.test(url) || /^[.~\\/]/.test(url)) {
    return `URL rechazada: "${safe}" parece una ruta local, no una URL remota.`;
  }
  if (url.includes('?') || url.includes('#')) {
    return `URL rechazada: "${safe}" contiene query o fragment, no permitido.`;
  }
  if (url.includes('\\')) {
    return `URL rechazada: "${safe}" contiene backslashes, no permitido.`;
  }
  return null;
}

/**
 * Valida una URL con esquema `://` (solo https y ssh).
 * @param {string} url
 * @param {RegExpMatchArray} schemeMatch
 * @returns {string|null}
 */
function validateSchemeUrl(url, schemeMatch) {
  const safe = sanitizeUrlForPrint(url);
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'https' && scheme !== 'ssh') {
    return `URL rechazada: "${safe}" usa protocolo ${scheme}://; solo se permite https://, ssh:// o scp git@host:ruta.`;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `URL rechazada: "${safe}" no es una URL válida.`;
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    return `URL rechazada: "${safe}" contiene query o fragment, no permitido.`;
  }
  if (!parsed.hostname) {
    return `URL rechazada: "${safe}" no tiene host.`;
  }
  const repoPath = parsed.pathname.replace(/^\/+/, '');
  if (repoPath === '') {
    return `URL rechazada: "${safe}" no tiene ruta de repositorio.`;
  }

  if (scheme === 'https') {
    if (parsed.username !== '' || parsed.password !== '') {
      return `URL rechazada: "${safe}" trae userinfo en https, no permitido.`;
    }
    return null;
  }

  // ssh://git@host[:puerto]/ruta
  if (parsed.username !== 'git') {
    const safeUser = parsed.username ? sanitizeTextForPrint(parsed.username) : '(vacío)';
    return `URL rechazada: "${safe}" usa userinfo "${safeUser}"; en ssh:// solo se permite "git" sin password.`;
  }
  if (parsed.password !== '') {
    return `URL rechazada: "${safe}" trae password en userinfo, no permitido.`;
  }
  if (parsed.port !== '' && !/^\d+$/.test(parsed.port)) {
    return `URL rechazada: "${safe}" tiene un puerto inválido.`;
  }
  // `ssh://git@host:22/path` se parsea como URL (puerto 22) antes de intentar
  // scp-style, así no se captura user="ssh://git".
  return null;
}

/**
 * Valida una URL scp-style `git@host:ruta` (solo user `git` sin password).
 * @param {string} url
 * @returns {string|null}
 */
function validateScpUrl(url) {
  const safe = sanitizeUrlForPrint(url);
  const scpMatch = url.match(/^([^@\s/:]+)@([^@\s/:]+):(.+)$/);
  if (!scpMatch) return null;
  const [, user, host, repoPath] = scpMatch;
  if (user !== 'git') {
    return `URL rechazada: "${safe}" usa userinfo "${sanitizeTextForPrint(user)}"; solo se permite "git" sin password en ssh/scp.`;
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host)) {
    return `URL rechazada: "${safe}" tiene un host inválido.`;
  }
  if (repoPath.replace(/^\/+/, '') === '') {
    return `URL rechazada: "${safe}" scp-style incompleta (falta ruta).`;
  }
  return null;
}

/**
 * Valida una URL de repositorio según las reglas de seguridad (ADV-104).
 * Solo acepta:
 *  - `https://host/ruta` (sin userinfo, sin query/fragment)
 *  - `ssh://git@host[:puerto]/ruta` (usuario `git` sin password)
 *  - `git@host:ruta` (scp-style)
 * Rechaza: file://, git://, ftp://, http://, rutas locales/Windows, credenciales,
 * query, fragment, whitespace, opciones git (`-...`), `::`/`ext::`.
 * Todos los mensajes sanitizan la URL para no filtrar credenciales.
 * Devuelve null si es válida, o un mensaje de error.
 * @param {string} url
 * @returns {string|null}
 */
export function validateRepoUrl(url) {
  if (typeof url !== 'string') {
    return 'URL de repositorio inválida (debe ser string).';
  }
  const basicErr = validateRepoUrlBasics(url);
  if (basicErr) return basicErr;

  const schemeMatch = url.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\//);
  if (schemeMatch) {
    return validateSchemeUrl(url, schemeMatch);
  }

  const scpMatch = url.match(/^([^@\s/:]+)@([^@\s/:]+):(.+)$/);
  if (scpMatch) {
    return validateScpUrl(url);
  }

  return `URL rechazada: "${sanitizeUrlForPrint(url)}" no es una URL https/ssh/scp válida.`;
}

/**
 * Parsea una URL ya validada a sus componentes de identidad. Host en
 * minúsculas, puerto default omitido (443 https / 22 ssh), transporte y
 * usuario fuera de la identidad.
 * @param {string} url
 * @returns {{host:string, port:string, path:string, transport:string}|null}
 */
function parseRepoUrlIdentity(url) {
  if (validateRepoUrl(url) !== null) return null;
  const schemeMatch = url.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\//);
  if (schemeMatch) {
    const parsed = new URL(url);
    const transport = parsed.protocol === 'ssh:' ? 'ssh' : 'https';
    const defaultPort = transport === 'https' ? '443' : '22';
    const port = parsed.port && parsed.port !== defaultPort ? parsed.port : '';
    return {
      host: parsed.hostname.toLowerCase(),
      port,
      path: normalizeRepoPath(parsed.pathname),
      transport,
    };
  }
  const scpMatch = url.match(/^git@([^:]+):(.+)$/);
  return {
    host: scpMatch[1].toLowerCase(),
    port: '',
    path: normalizeRepoPath(scpMatch[2]),
    transport: 'ssh',
  };
}

/**
 * Normaliza la ruta del repo: sin slashes iniciales/finales y sin sufijo .git.
 * @param {string} rawPath
 * @returns {string}
 */
function normalizeRepoPath(rawPath) {
  let p = String(rawPath).replace(/^\/+/, '');
  p = p.replace(/\/+$/, '');
  p = p.replace(/\.git$/i, '');
  p = p.replace(/\/+$/, '');
  return p;
}

/**
 * Normaliza una URL a su identidad de repositorio: `host[:puerto]/ruta`.
 * Transporte (https/ssh/scp) y usuario no forman parte de la identidad (ADV-103).
 * @param {string} url
 * @returns {string}
 */
export function normalizeUrl(url) {
  const identity = parseRepoUrlIdentity(String(url).trim());
  if (!identity) return String(url).trim();
  return `${identity.host}${identity.port ? ':' + identity.port : ''}/${identity.path}`;
}

/**
 * Transporte de una URL validada ('https' | 'ssh' | null).
 * @param {string} url
 * @returns {string|null}
 */
export function urlTransport(url) {
  const identity = parseRepoUrlIdentity(String(url).trim());
  return identity ? identity.transport : null;
}

// ---------------------------------------------------------------------------
// Validación de nombres (ADV-111, ADV-112)
// ---------------------------------------------------------------------------

/**
 * Valida que un nombre de proyecto sea kebab-case y no sea reservado de Windows.
 * Devuelve null si válido, mensaje de error si no.
 * @param {string} name
 * @returns {string|null}
 */
function validateProjectName(name) {
  if (typeof name !== 'string' || name.trim() === '') {
    return 'Nombre de proyecto vacío o inválido (debe ser string).';
  }
  const trimmed = name.trim();
  if (!PROJECT_NAME_PATTERN.test(trimmed)) {
    return `Nombre "${trimmed}" no es kebab-case válido (ej. mi-proyecto).`;
  }
  const upper = trimmed.toUpperCase();
  if (WINDOWS_RESERVED_NAMES.includes(upper)) {
    return `Nombre "${trimmed}" es un nombre reservado de Windows (${upper}).`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lectura y validación del catálogo (ADV-110, ADV-120, ADV-121)
// ---------------------------------------------------------------------------

/** Resultado de catálogo inválido con shape estable. */
function invalidCatalog(errors, sizeBytes) {
  return { valid: false, repos: null, errors, sizeBytes };
}

/**
 * Inspecciona el archivo del catálogo con lstat (sin seguir symlinks).
 * @param {string} catalogPath
 * @returns {{missing?:boolean, error?:string, sizeBytes?:number}}
 */
function inspectCatalogFile(catalogPath) {
  let lst;
  try {
    lst = fsNative.lstatSync(catalogPath);
  } catch (err) {
    if (err.code === 'ENOENT') return { missing: true };
    return { error: `No se pudo leer el catálogo "${catalogPath}": ${err.message}` };
  }
  if (lst.isSymbolicLink()) {
    return { error: `El catálogo "${catalogPath}" es un symlink/junction; se rechaza (ADV-121).` };
  }
  if (!lst.isFile()) {
    return { error: `El catálogo "${catalogPath}" no es un archivo regular.` };
  }
  if (lst.size > WORKSPACE_CATALOG_MAX_BYTES) {
    return {
      error: `El catálogo excede ${WORKSPACE_CATALOG_MAX_BYTES} bytes (${lst.size} bytes). Límites: <=256 KB, <=200 repos.`,
      sizeBytes: lst.size,
    };
  }
  return { sizeBytes: lst.size };
}

/**
 * Lee y parsea el catálogo JSON.
 * @param {string} catalogPath
 * @returns {{data?:any, error?:string}}
 */
function readCatalogData(catalogPath) {
  let raw;
  try {
    raw = fs.readFileSync(catalogPath, 'utf8');
  } catch (err) {
    return { error: `No se pudo leer el catálogo "${catalogPath}": ${err.message}` };
  }
  try {
    return { data: JSON.parse(raw.replace(/^\uFEFF/, '')) };
  } catch (err) {
    return { error: `El catálogo no es JSON válido: ${err.message}` };
  }
}

/**
 * Valida la forma general del catálogo (objeto, version, repos y límites).
 * @param {any} data
 * @param {string[]} errors
 * @returns {boolean} true si se puede continuar validando entradas
 */
function validateCatalogShape(data, errors) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    const kind = data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data;
    errors.push(`El catálogo debe ser un objeto JSON (version + repos); obtuvo ${kind}.`);
    return false;
  }
  if (data.version !== WORKSPACE_CATALOG_VERSION) {
    errors.push(`version debe ser ${WORKSPACE_CATALOG_VERSION}, obtuvo ${data.version}`);
  }
  if (!Array.isArray(data.repos)) {
    errors.push('"repos" debe ser un array.');
    return false;
  }
  if (data.repos.length > WORKSPACE_CATALOG_MAX_REPOS) {
    errors.push(
      `El catálogo tiene ${data.repos.length} repos; el máximo permitido es ${WORKSPACE_CATALOG_MAX_REPOS} repos.`
    );
    return false;
  }
  return true;
}

/**
 * Valida una entrada de `repos` (nombre/url, unicidad normalizada, sin extras).
 * @param {any} repo
 * @param {string} idx
 * @param {Set<string>} seenNames
 * @param {Set<string>} seenUrls
 * @param {string[]} errors
 */
function validateCatalogEntry(repo, idx, seenNames, seenUrls, errors) {
  if (repo === null || typeof repo !== 'object' || Array.isArray(repo)) {
    errors.push(`${idx}: entrada inválida (debe ser objeto con name y url).`);
    return;
  }
  const extraKeys = Object.keys(repo).filter((k) => k !== 'name' && k !== 'url' && k !== 'branch');
  if (extraKeys.length > 0) {
    errors.push(`${idx}: propiedades no permitidas: ${extraKeys.join(', ')}.`);
  }

  const nameErr = validateProjectName(repo.name);
  if (nameErr) {
    errors.push(`${idx}: ${nameErr}`);
  } else {
    const nameKey = repo.name.toLowerCase();
    if (seenNames.has(nameKey)) {
      errors.push(`${idx}: nombre duplicado (case-insensitive) "${repo.name}".`);
    } else {
      seenNames.add(nameKey);
    }
  }

  const urlErr = validateRepoUrl(repo.url);
  if (urlErr) {
    errors.push(`${idx}: ${urlErr}`);
  } else {
    const urlKey = normalizeUrl(repo.url);
    if (seenUrls.has(urlKey)) {
      errors.push(`${idx}: URL duplicada (normalizada) "${sanitizeUrlForPrint(repo.url)}".`);
    } else {
      seenUrls.add(urlKey);
    }
  }
}

/**
 * Valida una lista de repos[] con el mismo contrato del catálogo (name kebab
 * con mayúsculas via PROJECT_NAME_PATTERN, reservados Windows rechazados, url
 * validada, unicidad case-insensitive + URL normalizada, branch metadata).
 * Reutiliza validateCatalogEntry (firma/mensajes/reutilización; no se duplica).
 * Exportado para tests (Q-028d-2).
 * @param {Array} repos
 * @param {string[]} errors
 */
export function validateRepoList(repos, errors) {
  if (!Array.isArray(repos)) {
    errors.push('repos debe ser un array.');
    return;
  }
  const seenNames = new Set();
  const seenUrls = new Set();
  for (const [i, repo] of repos.entries()) {
    validateCatalogEntry(repo, `repos[${i}]`, seenNames, seenUrls, errors);
  }
}

/**
 * Lee y valida el catálogo completo antes de cualquier escritura.
 * Devuelve { valid, repos, errors, sizeBytes } sin lanzar TypeError ante
 * formas inesperadas (JSON null, repos:[null], etc.).
 * @param {string} catalogPath
 * @returns {Promise<{valid:boolean, repos:Array|null, errors:string[], sizeBytes:number}>}
 */
async function loadAndValidateCatalog(catalogPath) {
  const inspected = inspectCatalogFile(catalogPath);
  if (inspected.missing) {
    return { valid: true, repos: null, errors: [], sizeBytes: 0 }; // ausente => 0 clones
  }
  const sizeBytes = inspected.sizeBytes ?? 0;
  if (inspected.error) {
    return invalidCatalog([inspected.error], sizeBytes);
  }

  const read = readCatalogData(catalogPath);
  if (read.error) {
    return invalidCatalog([read.error], sizeBytes);
  }

  const errors = [];
  if (!validateCatalogShape(read.data, errors)) {
    return invalidCatalog(errors, sizeBytes);
  }

  // Validación estructurada en código (no solo schema): unicidad de name y url
  // normalizada, URLs válidas, nombres válidos (ADV-113, ADV-104, ADV-111, ADV-112).
  // Reutiliza validateRepoList (mismo loop, mismos prefijos repos[i], Sets internos).
  validateRepoList(read.data.repos, errors);

  if (errors.length > 0) {
    return invalidCatalog(errors, sizeBytes);
  }
  return { valid: true, repos: read.data.repos, errors: [], sizeBytes };
}

// ---------------------------------------------------------------------------
// Detección de herramientas (ADV-115, ADV-116)
// ---------------------------------------------------------------------------

/**
 * Detecta si una herramienta está disponible con spawn (sin where/which) y
 * timeout. ENOENT o exit!=0 => ausente. herdr solo si HERDR_ENV === '1'.
 * @param {string} tool
 * @param {Object} opts
 * @param {boolean} [opts.herdr=false]
 * @returns {Promise<boolean>}
 */
async function toolAvailable(tool, opts = {}) {
  const { herdr = false } = opts;
  if (tool === 'herdr' && process.env.HERDR_ENV !== '1') {
    return false; // herdr solo aviso, no requisito duro
  }
  // Mismo entorno mínimo (allowlist) que git: nunca hereda process.env (ADV-102).
  const res = await spawnCapture(tool, ['--version'], {
    cwd: process.cwd(),
    env: minimalEnv(),
    timeoutMs: TOOL_TIMEOUT_MS,
  });
  return res.code === 0;
}

/**
 * Verifica las herramientas duras: git y node (ADV-115, ADV-116).
 * `probeTool` es inyectable para tests (evita spawn real).
 * Devuelve { ok, missing: string[], warnings: string[] }.
 * @param {function(string, Object=): Promise<boolean>} [probeTool]
 * @returns {Promise<{ok:boolean, missing:string[], warnings:string[]}>}
 */
async function checkHardTools(probeTool) {
  const rawProbe = typeof probeTool === 'function'
    ? probeTool
    : (tool, o) => toolAvailable(tool === 'node' ? process.execPath : tool, o);
  const probe = async (tool, o) => {
    try {
      return Boolean(await rawProbe(tool, o));
    } catch {
      return false;
    }
  };
  const missing = [];
  const warnings = [];

  const gitOk = await probe('git');
  if (!gitOk) missing.push('git');

  // Node siempre está presente (corre sobre node), pero se verifica por contrato.
  const nodeOk = await probe('node');
  if (!nodeOk) missing.push('node');

  // gh, python, opencode: solo avisos (no duros).
  for (const tool of ['gh', 'python', 'python3', 'opencode']) {
    const ok = await probe(tool);
    if (!ok) warnings.push(`${tool} no detectado (opcional, solo aviso)`);
  }

  // herdr solo si HERDR_ENV==='1' (ADV-116); si no está activado, silencio.
  if (process.env.HERDR_ENV === '1') {
    const herdrOk = await probe('herdr', { herdr: true });
    if (!herdrOk) warnings.push('herdr no detectado (HERDR_ENV=1 pero herdr ausente; solo aviso)');
  }

  return { ok: missing.length === 0, missing, warnings };
}

// ---------------------------------------------------------------------------
// Seguridad de paths: symlinks/junctions (ADV-105, ADV-121)
// ---------------------------------------------------------------------------

/**
 * Valida que ningún componente existente de `p` sea symlink/junction.
 * Acepta componentes ENOENT (aún no creados).
 * @param {string} p
 * @throws {Error} si encuentra symlink/junction
 */
export function assertNoSymlinkComponents(p) {
  const resolved = path.resolve(p);
  const root = path.parse(resolved).root;
  const parts = resolved.slice(root.length).split(path.sep);
  let acc = root;
  for (const part of parts) {
    if (!part) continue;
    acc = path.join(acc, part);
    let st;
    try {
      st = fsNative.lstatSync(acc);
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new Error(
        `Ruta rechazada: "${acc}" es un symlink/junction; se aborta para no escribir/clonar sobre enlaces simbólicos.`
      );
    }
  }
}

/**
 * Indica si un directorio existente está vacío (sin entradas).
 * Un error de lectura se trata como "no vacío" para no clonar a ciegas.
 * @param {string} dir
 * @returns {boolean}
 */
function isDirectoryEmpty(dir) {
  try {
    return fsNative.readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

/**
 * Verifica estado de un destino justo antes de clonar: padre existente y
 * directorio, destino inexistente o directorio vacío, sin symlinks/junction.
 * @param {string} dest
 * @returns {{code:string, message:string}|null}
 */
function checkCloneTarget(dest) {
  try {
    assertNoSymlinkComponents(dest);
  } catch (err) {
    return { code: 'SYMLINK_DETECTED', message: err.message };
  }

  const parent = path.dirname(dest);
  let parentStat;
  try {
    parentStat = fsNative.lstatSync(parent);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { code: 'PARENT_MISSING', message: `El padre "${parent}" no existe al momento de clonar.` };
    }
    return { code: 'PARENT_UNREADABLE', message: `No se pudo inspeccionar "${parent}": ${err.message}` };
  }
  if (parentStat.isSymbolicLink()) {
    return { code: 'SYMLINK_DETECTED', message: `El padre "${parent}" es un symlink/junction; se aborta el clone.` };
  }
  if (!parentStat.isDirectory()) {
    return { code: 'PARENT_NOT_DIR', message: `El padre "${parent}" no es un directorio; se aborta el clone.` };
  }

  let destStat;
  try {
    destStat = fsNative.lstatSync(dest);
  } catch (err) {
    if (err.code === 'ENOENT') return null; // destino ausente: listo para clonar
    return { code: 'DEST_UNREADABLE', message: `No se pudo inspeccionar "${dest}": ${err.message}` };
  }
  if (destStat.isSymbolicLink()) {
    return { code: 'SYMLINK_DETECTED', message: `El destino "${dest}" es un symlink/junction; se aborta el clone.` };
  }
  if (destStat.isDirectory() && isDirectoryEmpty(dest)) {
    return null; // directorio vacío preexistente: git clone puede usarlo
  }
  return {
    code: 'DEST_APPEARED',
    message: `El destino "${dest}" apareció antes del clone; no se destruye ni se sobreescribe.`,
  };
}

// ---------------------------------------------------------------------------
// Detección de repo existente (ADV-108)
// ---------------------------------------------------------------------------

/**
 * Detecta si `dest` es ya un repositorio git propio (no un subdirectorio de un
 * repo padre). Usa `runGit` inyectable; no invoca git si no hay `.git`.
 * @param {string} dest
 * @param {function(string[], Object=): Promise<{code:number, stdout:string, stderr:string}>} runGit
 * @returns {Promise<{isRepo:boolean, isOwnRoot:boolean, origin:string|null}>}
 */
async function detectExistingRepo(dest, runGit) {
  if (!fsNative.existsSync(path.join(dest, '.git'))) {
    return { isRepo: false, isOwnRoot: false, origin: null };
  }
  const toplevel = await gitShowToplevel(dest, runGit);
  if (toplevel.code !== 0) {
    return { isRepo: false, isOwnRoot: false, origin: null };
  }
  // git devuelve el toplevel con `/` aun en Windows; normalizar ambos lados.
  const top = path.resolve(toplevel.stdout.trim());
  const destResolved = path.resolve(dest);
  const isOwnRoot = top.toLowerCase() === destResolved.toLowerCase();

  // Leer origin crudo (ADV-103).
  const originRes = await gitGetOrigin(dest, runGit);
  const origin = originRes.code === 0 ? originRes.stdout.trim() : null;

  return { isRepo: true, isOwnRoot, origin };
}

/**
 * Redacta la razón de "sin cambios" distinguiendo si el transporte cambió.
 * @param {string} origin
 * @param {string} catalogUrl
 * @param {string} catalogSanitized
 * @returns {string}
 */
function describeUnchangedReason(origin, catalogUrl, catalogSanitized) {
  const originTransport = urlTransport(origin);
  const catalogTransport = urlTransport(catalogUrl);
  if (originTransport && catalogTransport && originTransport !== catalogTransport) {
    return `origin equivalente (transporte distinto: origin usa ${originTransport}, catálogo usa ${catalogTransport}): "${catalogSanitized}". Sin cambios.`;
  }
  return `origin equivalente: "${catalogSanitized}". Sin cambios.`;
}

// ---------------------------------------------------------------------------
// Planificación (ADV-107, ADV-106)
// ---------------------------------------------------------------------------

/**
 * Resultado de planificación de una operación de clonación.
 * @typedef {Object} ClonePlanEntry
 * @property {string} action - 'clone' | 'unchanged' | 'origin-mismatch' | 'skip' | 'error'
 * @property {string} name
 * @property {string} url
 * @property {string} urlSanitized
 * @property {string} dest
 * @property {string} reason
 * @property {boolean} willClone
 * @property {string|null} error
 */

/** Construye una entrada de plan con el shape estable. */
function makePlanEntry(repo, dest, urlSanitized, action, reason, { willClone = false, error = null } = {}) {
  return {
    action,
    name: repo.name,
    url: repo.url,
    urlSanitized,
    dest,
    reason,
    willClone,
    error,
  };
}

/**
 * Clasifica el destino cuando no es un repo git propio: ausente => clone,
 * directorio vacío => clone, directorio con contenido => PARTIAL_DIR,
 * archivo => DEST_NOT_DIR.
 * @param {Object} repo
 * @param {string} dest
 * @param {string} urlSanitized
 * @returns {ClonePlanEntry}
 */
function planDestinationState(repo, dest, urlSanitized) {
  let destStat = null;
  try {
    destStat = fsNative.lstatSync(dest);
  } catch {
    destStat = null;
  }

  if (destStat && !destStat.isDirectory()) {
    return makePlanEntry(
      repo,
      dest,
      urlSanitized,
      'error',
      `El destino "${dest}" existe y no es un directorio; no se toca.`,
      { error: 'DEST_NOT_DIR' }
    );
  }
  if (destStat && destStat.isDirectory() && !isDirectoryEmpty(dest)) {
    return makePlanEntry(
      repo,
      dest,
      urlSanitized,
      'error',
      `Directorio parcial sin .git en "${dest}": clone previo incompleto. Elimínelo manualmente antes de reintentar. No se borra automáticamente.`,
      { error: 'PARTIAL_DIR' }
    );
  }

  const suffix = destStat && destStat.isDirectory() ? ' (directorio vacío existente)' : '';
  return makePlanEntry(
    repo,
    dest,
    urlSanitized,
    'clone',
    `Clonar "${urlSanitized}" en "${dest}${suffix}".`,
    { willClone: true }
  );
}

/**
 * Planea una entrada del catálogo (sin escribir ni clonar).
 * @param {Object} repo
 * @param {string} projectsDir
 * @param {Function} runGit
 * @returns {Promise<ClonePlanEntry>}
 */
async function planCloneEntry(repo, projectsDir, runGit) {
  const dest = path.join(projectsDir, repo.name);
  const urlSanitized = sanitizeUrlForPrint(repo.url);

  // lstat de cada componente del destino (incluye projects/ y el propio dest).
  try {
    assertNoSymlinkComponents(dest);
  } catch (err) {
    return makePlanEntry(repo, dest, urlSanitized, 'error', err.message, {
      error: 'SYMLINK_DETECTED',
    });
  }

  // Detectar repo existente (ADV-108).
  const existing = await detectExistingRepo(dest, runGit);
  if (existing.isRepo && existing.isOwnRoot) {
    // Repo existente: comparar origin normalizado (ADV-103).
    if (existing.origin && normalizeUrl(existing.origin) === normalizeUrl(repo.url)) {
      return makePlanEntry(
        repo,
        dest,
        urlSanitized,
        'unchanged',
        describeUnchangedReason(existing.origin, repo.url, urlSanitized)
      );
    }
    return makePlanEntry(
      repo,
      dest,
      urlSanitized,
      'origin-mismatch',
      `El repo ya existe en "${dest}" pero origin="${sanitizeUrlForPrint(existing.origin ?? '')}" no equivale al catálogo "${urlSanitized}". No se destruye ni se re-clona (fail-loud).`,
      { error: 'ORIGIN_MISMATCH' }
    );
  }
  if (existing.isRepo && !existing.isOwnRoot) {
    return makePlanEntry(
      repo,
      dest,
      urlSanitized,
      'error',
      `El destino "${dest}" está dentro de otro repo git (toplevel distinto); no se clona ni se modifica.`,
      { error: 'NESTED_REPO' }
    );
  }

  return planDestinationState(repo, dest, urlSanitized);
}

/**
 * Planea qué hacer con cada entrada del catálogo sin escribir ni clonar.
 * Valida que targetDir y cada destino no tengan symlinks/junction (ADV-105).
 * @param {Array} repos
 * @param {string} projectsDir
 * @param {function(string[], Object=): Promise<{code:number, stdout:string, stderr:string}>} runGit
 * @returns {Promise<Array<ClonePlanEntry>>}
 */
async function planClones(repos, projectsDir, runGit) {
  const entries = [];
  for (const repo of repos) {
    entries.push(await planCloneEntry(repo, projectsDir, runGit));
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Ejecución de clones (runner inyectable para tests, ADV-123)
// ---------------------------------------------------------------------------

/**
 * Firma del runner de clonación inyectable.
 * @typedef {function(string, string): Promise<{code:number, stdout:string, stderr:string}>} CloneRunner
 */

/**
 * Runner real: ejecuta `git clone` (sin red en tests; se inyecta un fake).
 * @param {string} url
 * @param {string} dest
 * @returns {Promise<{code:number, stdout:string, stderr:string}>}
 */
async function realCloneRunner(url, dest) {
  try {
    assertNoSymlinkComponents(dest);
  } catch (err) {
    return { code: 2, stdout: '', stderr: err.message };
  }
  return gitSpawn(['clone', url, dest], { cwd: path.dirname(dest) });
}

/**
 * Ejecuta los clones planificados (solo willClone === true). Re-lstat padre y
 * destino inmediatamente antes de cada clone; si aparece symlink/junction o el
 * destino se materializa, aborta el lote sin destruir nada.
 * @param {Array} entries
 * @param {CloneRunner} cloneRunner
 * @returns {Promise<Array>} entradas actualizadas con resultado
 */
async function executeClones(entries, cloneRunner) {
  const results = [];
  let abortInfo = null;
  for (const entry of entries) {
    if (!entry.willClone) {
      results.push({ ...entry });
      continue;
    }
    if (abortInfo) {
      results.push({
        ...entry,
        action: 'clone-failed',
        reason: `No se clonó "${entry.dest}": lote abortado (${abortInfo}).`,
        error: 'ABORTED',
        cloneResult: null,
      });
      continue;
    }
    const guard = checkCloneTarget(entry.dest);
    if (guard) {
      abortInfo = guard.message;
      results.push({
        ...entry,
        action: 'clone-failed',
        reason: guard.message,
        error: guard.code,
        cloneResult: null,
      });
      continue;
    }
    try {
      const res = await cloneRunner(entry.url, entry.dest);
      const detail = sanitizeTextForPrint(res.stderr || res.stdout || res.err || 'sin detalle');
      results.push({
        ...entry,
        action: res.code === 0 ? 'cloned' : 'clone-failed',
        reason: res.code === 0
          ? `Clonado OK en "${entry.dest}".`
          : `Clone falló en "${entry.dest}": ${detail}`.trim(),
        error: res.code === 0 ? null : 'CLONE_FAILED',
        cloneResult: { code: res.code, out: res.stdout, err: res.stderr },
      });
    } catch (err) {
      results.push({
        ...entry,
        action: 'clone-failed',
        reason: `Clone falló en "${entry.dest}": ${sanitizeTextForPrint(err.message)}`,
        error: 'CLONE_ERROR',
        cloneResult: { code: 2, out: '', err: err.message },
      });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Confirmación interactiva (solo TTY)
// ---------------------------------------------------------------------------

/**
 * Confirmación real vía stdin (solo TTY). Lee una línea y acepta y/Y/s/Si/sí.
 * Usa `node:readline` importado en ESM (nunca require).
 * @param {string} [question]
 * @returns {Promise<boolean>}
 */
export function realConfirm(question = '¿Proceder a clonar los repos del catálogo? (y/N): ') {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    let answered = false;
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      const a = String(answer || '').trim().toLowerCase();
      resolve(a === 'y' || a === 'yes' || a === 's' || a === 'si' || a === 'sí');
    });
    rl.on('close', () => {
      if (!answered) resolve(false);
    });
  });
}

// ---------------------------------------------------------------------------
// Operación principal: bootstrap
// ---------------------------------------------------------------------------

/** Resumen vacío con el shape estable de la API. */
function emptySummary() {
  return {
    total: 0,
    cloned: 0,
    unchanged: 0,
    failed: 0,
    skipped: 0,
    originMismatch: 0,
    errors: 0,
  };
}

/**
 * Resume las entradas en un resumen contable. `failed` (clone-failed) se
 * cuenta aparte y se suma a `errors`; nunca cae en `skipped`.
 * @param {Array} entries
 * @returns {Object}
 */
function summarizeEntries(entries) {
  const summary = emptySummary();
  summary.total = entries.length;
  for (const e of entries) {
    const isErrorAction =
      e.action === 'error' || e.action === 'clone-failed' || e.action === 'origin-mismatch';

    if (e.action === 'cloned') summary.cloned++;
    else if (e.action === 'unchanged') summary.unchanged++;
    else if (e.action === 'clone-failed') {
      summary.failed++;
      summary.errors++;
    } else if (e.action === 'origin-mismatch') {
      summary.originMismatch++;
      summary.errors++;
    } else if (e.action === 'error') {
      summary.errors++;
    } else {
      summary.skipped++;
    }

    // Cualquier entrada con `error` que no haya sido clasificada arriba
    // también suma a errors (nunca silenciar un fallo).
    if (e.error && !isErrorAction) summary.errors++;
  }
  return summary;
}

/**
 * Opciones de bootstrap.
 * @typedef {Object} BootstrapOptions
 * @property {string} [dir] - Directorio destino (default: cwd)
 * @property {boolean} [dryRun=false] - No escribir ni clonar
 * @property {boolean} [yes=false] - Saltar confirmación (--yes)
 * @property {CloneRunner} [cloneRunner] - Runner inyectable para tests
 * @property {function(string[], Object=): Promise<{code:number, stdout:string, stderr:string}>} [runGit] - Runner git inyectable para tests
 * @property {function(string, Object=): Promise<boolean>} [probeTool] - Prober de herramientas inyectable para tests
 * @property {function():Promise<boolean>} [confirm] - Confirmación inyectable
 * @property {boolean} [isTTY] - Si la entrada es TTY (inyectable)
 */

/**
 * Resultado de bootstrap.
 * @typedef {Object} BootstrapResult
 * @property {string} status - 'ok' | 'dry-run' | 'error'
 * @property {Array} entries - entradas de plan/resultado
 * @property {Object} summary - contadores separados
 * @property {number} exitCode - 0 o 2
 * @property {Array} warnings - avisos informativos
 * @property {boolean} [manifestError] - true si el error proviene de la resolución
 *   de fuente/manifiesto (JSON roto, schema inválido, v2 con repos mal formado,
 *   symlink); bootstrapAction lo imprime por el camino ❌ Error:.
 */

/** Resultado de error de bootstrap con el shape estable. */
function errorResult(warnings, messages, entries = [], summary = emptySummary(), opts = {}) {
  const extra = Array.isArray(messages) ? messages : [messages];
  return {
    status: 'error',
    entries,
    summary,
    exitCode: 2,
    warnings: [...warnings, ...extra],
    ...(opts.manifestError ? { manifestError: true } : {}),
  };
}

/** Resultado de error de plan (incluye entradas y aviso de dry-run). */
function planErrorResult(planEntries, warnings, dryRun) {
  const planWarnings = planEntries
    .filter((e) => e.error)
    .map((e) => `${e.name}: ${e.reason}`);
  const extra = [
    ...planWarnings,
    ...(dryRun ? ['dry-run con errores de plan: no se escribió ni se clonó nada.'] : []),
  ];
  return errorResult(warnings, extra, planEntries, summarizeEntries(planEntries));
}

/**
 * Resuelve la confirmación previa a clonar (solo si hay clones y no es
 * dry-run ni --yes). Devuelve null si se puede proceder, o un resultado error.
 * @returns {Promise<BootstrapResult|null>}
 */
async function resolveConfirmation({
  clonesPlanned,
  dryRun,
  yes,
  confirm,
  isTTY,
  planEntries,
  warnings,
}) {
  if (clonesPlanned === 0 || dryRun || yes) return null;
  const summary = summarizeEntries(planEntries);
  let shouldProceed = false;

  if (typeof confirm === 'function') {
    // Confirmación inyectada (tests / llamador): se usa tal cual, con o sin TTY.
    try {
      shouldProceed = Boolean(await confirm());
    } catch (err) {
      return errorResult(warnings, `Confirmación falló: ${err.message}. No se clonó nada.`, planEntries, summary);
    }
  } else if (isTTY) {
    shouldProceed = await realConfirm();
  } else {
    return errorResult(
      warnings,
      `Se requieren ${clonesPlanned} clone(s) pero no se pasó --yes y no hay TTY para confirmar.`,
      planEntries,
      summary
    );
  }

  if (!shouldProceed) {
    return errorResult(
      warnings,
      'Confirmación cancelada por el usuario. No se clonó nada.',
      planEntries,
      summary
    );
  }
  return null;
}

/**
 * Re-valida y crea `<targetDir>/projects/` solo tras plan y confirmación.
 * Devuelve null si ok, o un resultado error.
 * @returns {BootstrapResult|null}
 */
function prepareProjectsDir(projectsDir, planEntries, warnings) {
  const summary = summarizeEntries(planEntries);
  try {
    assertNoSymlinkComponents(projectsDir);
    let projectsStat = null;
    try {
      projectsStat = fsNative.lstatSync(projectsDir);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (projectsStat && !projectsStat.isDirectory()) {
      return errorResult(warnings, `"${projectsDir}" existe y no es un directorio.`, planEntries, summary);
    }
    if (!projectsStat) {
      fsNative.mkdirSync(projectsDir, { recursive: true });
    }
    return null;
  } catch (err) {
    return errorResult(warnings, err.message, planEntries, summary);
  }
}

/**
 * Resuelve la fuente de repos para bootstrap (Q-028d-2):
 * - workspace.json ausente → se usa el catálogo como hoy.
 * - workspace.json presente: lstat (sin seguir symlinks). symlink/junction o
 *   no-archivo → error estructurado (fail-loud).
 * - Presente: leer + JSON.parse (BOM-tolerante). JSON roto → error exit 2.
 *   validar contra validateWorkspaceManifest; inválido → error exit 2.
 * - version 1 → catálogo como hoy.
 * - version 2 → fuente exclusiva; validar repos[] con validateRepoList.
 *   El catálogo NO se lee ni valida: solo se comprueba su existencia con
 *   lstat/existsSync. Avisos de precedencia en `warnings`.
 * Los errores se devuelven como errorResult ESTRICTO (manifestError: true) para
 * que bootstrapAction los imprima por el camino ❌ Error: (F-16).
 * @param {string} targetDir
 * @param {string[]} warnings
 * @returns {Promise<{repos?:Array|null, source:'catalog'|'manifest-v2'|'none', result?:BootstrapResult}>}
 */
async function resolveWorkspaceSource(targetDir, warnings) {
  const wsPath = path.join(targetDir, WORKSPACE_MANIFEST_NAME);
  let wsStat;
  try {
    wsStat = fsNative.lstatSync(wsPath);
  } catch (err) {
    if (err.code === 'ENOENT') {
      // Sin manifest: continuar con el catálogo como hoy.
      return { repos: null, source: 'catalog' };
    }
    return {
      result: errorResult(
        warnings,
        `No se pudo inspeccionar "${WORKSPACE_MANIFEST_NAME}": ${err.message}`,
        [],
        emptySummary(),
        { manifestError: true }
      ),
    };
  }
  if (wsStat.isSymbolicLink() || !wsStat.isFile()) {
    return {
      result: errorResult(
        warnings,
        `"${WORKSPACE_MANIFEST_NAME}" es un symlink/junction o no es un archivo regular; se rechaza (fail-loud).`,
        [],
        emptySummary(),
        { manifestError: true }
      ),
    };
  }

  // Leer + parsear (BOM-tolerante como el catálogo).
  let raw;
  try {
    raw = fs.readFileSync(wsPath, 'utf8');
  } catch (err) {
    return {
      result: errorResult(
        warnings,
        `No se pudo leer "${WORKSPACE_MANIFEST_NAME}": ${err.message}`,
        [],
        emptySummary(),
        { manifestError: true }
      ),
    };
  }
  let data;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    return {
      result: errorResult(
        warnings,
        `${WORKSPACE_MANIFEST_NAME} no es JSON válido: ${err.message}`,
        [],
        emptySummary(),
        { manifestError: true }
      ),
    };
  }

  const validation = validateWorkspaceManifest(data);
  if (!validation.valid) {
    return {
      result: errorResult(
        warnings,
        `${WORKSPACE_MANIFEST_NAME} inválido (v1 o v2): ${validation.errors.join('; ')}`,
        [],
        emptySummary(),
        { manifestError: true }
      ),
    };
  }

  if (data.version === 1) {
    // v1 → el catálogo sigue siendo la fuente (sin cambios de comportamiento).
    return { repos: null, source: 'catalog' };
  }

  // version 2 → fuente exclusiva sobre el catálogo (sin fusión).
  const repos = Array.isArray(data.repos) ? data.repos : [];
  const repoErrors = [];
  validateRepoList(repos, repoErrors);
  if (repoErrors.length > 0) {
    return {
      result: errorResult(warnings, repoErrors, [], emptySummary(), { manifestError: true }),
    };
  }

  // El catálogo NO se lee ni valida: solo comprueba su existencia.
  const catalogPath = path.join(targetDir, WORKSPACE_CATALOG_NAME);
  const catalogExists = fs.existsSync(catalogPath);
  if (catalogExists) {
    warnings.push(`Precedencia: ${WORKSPACE_MANIFEST_NAME} v2 gana; ${WORKSPACE_CATALOG_NAME} ignorado.`);
  } else {
    warnings.push(`${WORKSPACE_MANIFEST_NAME} v2 gana: ${repos.length} repos (${WORKSPACE_CATALOG_NAME} no presente).`);
  }
  return { repos, source: 'manifest-v2' };
}

/**
 * Carga y valida el catálogo; devuelve `{ repos }` o `{ result }` (error/ok).
 * Ausente => ok con 0 clones + aviso (guardian), exit 0.
 * @returns {Promise<{repos?:Array, result?:BootstrapResult}>}
 */
async function resolveCatalog(targetDir, catalogPath, warnings) {
  const catalog = await loadAndValidateCatalog(catalogPath);
  if (!catalog.valid) {
    return { result: errorResult(warnings, catalog.errors) };
  }
  if (catalog.repos === null) {
    return {
      result: {
        status: 'ok',
        entries: [],
        summary: emptySummary(),
        exitCode: 0,
        warnings: [...warnings, `Catálogo "${WORKSPACE_CATALOG_NAME}" ausente en "${targetDir}": 0 repos a clonar.`],
      },
    };
  }
  return { repos: catalog.repos };
}

/** Resultado de dry-run con el plan (sin escribir ni clonar). */
function dryRunResult(planEntries, warnings) {
  return {
    status: 'dry-run',
    entries: planEntries,
    summary: summarizeEntries(planEntries),
    exitCode: 0,
    warnings: [...warnings, 'dry-run: no se escribió ni se clonó nada.'],
  };
}

/** Resultado final tras ejecutar clones; any failed/error => exit 2. */
function executionResult(results, warnings) {
  const summary = summarizeEntries(results);
  const hasErrors = results.some(
    (e) => e.action === 'clone-failed' || e.action === 'error' || e.action === 'origin-mismatch'
  );
  const exitCode = hasErrors ? 2 : 0;
  return {
    status: exitCode === 0 ? 'ok' : 'error',
    entries: results,
    summary,
    exitCode,
    warnings,
  };
}

/**
 * Ejecuta `g360 workspace bootstrap [dir] [--dir] [--dry-run] [--yes]`.
 * La lib NO llama a console.log/error ni process.exit; el CLI presenta.
 * @param {Object} opts
 * @returns {Promise<BootstrapResult>}
 */
export async function bootstrap(opts = {}) {
  const {
    dir = '.',
    dryRun = false,
    yes = false,
    cloneRunner = realCloneRunner,
    runGit = defaultGitRunner,
    probeTool,
    confirm,
    isTTY = false,
  } = opts;

  const targetDir = path.resolve(process.cwd(), dir);
  const projectsDir = path.join(targetDir, PROJECTS_DIR_REL);
  const catalogPath = path.join(targetDir, WORKSPACE_CATALOG_NAME);
  const warnings = [];

  // Paso 0: raíz destino sin symlinks/junction (ADV-105). Se valida ANTES de
  // leer workspace.json para no leer el manifiesto a través de una ruta con
  // symlink/junction (foco Windows: junctions). Luego sigue el orden actual:
  // source -> herramientas -> catálogo.
  try {
    assertNoSymlinkComponents(targetDir);
  } catch (err) {
    return errorResult(warnings, err.message);
  }

  // Paso 1: resolver la fuente de repos (Q-028d-2). workspace.json v2, si existe,
  // es fuente exclusiva y tiene precedencia sobre el catálogo. Este paso va
  // ANTES del chequeo de herramientas para que el manifest inválido se reporte
  // antes que "herramientas ausentes" (F-20, preserva precedencia de mensajes).
  const source = await resolveWorkspaceSource(targetDir, warnings);
  if (source.result) return source.result;

  // Paso 2: herramientas duras (ADV-115, ADV-116) — git y node son duros.
  const tools = await checkHardTools(probeTool);
  warnings.push(...tools.warnings);
  if (!tools.ok) {
    return errorResult(
      warnings,
      `Herramientas requeridas ausentes: ${tools.missing.join(', ')}. Instálelas y reintente.`
    );
  }

  // Paso 3: obtener la lista de repos (ADV-110).
  let repos;
  if (source.source === 'manifest-v2') {
    // Fuente exclusiva: workspace.json v2. El catálogo NO se lee ni valida.
    repos = source.repos;
  } else {
    // source === 'catalog': resolver el catálogo como hoy.
    const catalog = await resolveCatalog(targetDir, catalogPath, warnings);
    if (catalog.result) return catalog.result;
    repos = catalog.repos;
  }

  // Paso 4: plan (ADV-107) — planificar antes de escribir/clonar.
  const planEntries = await planClones(repos, projectsDir, runGit);
  if (planEntries.some((e) => e.error)) {
    return planErrorResult(planEntries, warnings, dryRun);
  }

  const clonesPlanned = planEntries.filter((e) => e.willClone).length;

  // Paso 5: TTY / confirmación (ADV-107, ADV-119).
  const confirmError = await resolveConfirmation({
    clonesPlanned,
    dryRun,
    yes,
    confirm,
    isTTY,
    planEntries,
    warnings,
  });
  if (confirmError) return confirmError;

  // Paso 6: escritura + clones (ADV-107).
  if (dryRun) return dryRunResult(planEntries, warnings);

  if (clonesPlanned > 0) {
    const prepareError = prepareProjectsDir(projectsDir, planEntries, warnings);
    if (prepareError) return prepareError;
  }

  const results = await executeClones(planEntries, cloneRunner);
  return executionResult(results, warnings);
}

// ---------------------------------------------------------------------------
// Auditoría ecosistémica informativa (librería, read-only, sin red/instalación)
// ---------------------------------------------------------------------------

/**
 * Audita los repos clonados bajo `<targetDir>/projects/` con los checks de
 * autosuficiencia de la librería (sin spawn, sin red y sin instalar nada).
 * Los repos sin `node_modules` se omiten: un clone recién bajado no debe
 * producir un falso rojo. Un fallo interno se devuelve como aviso, nunca
 * lanza ni cambia el exit code de bootstrap.
 * @param {string} targetDir
 * @param {Object} [opts]
 * @param {function(string): Promise<Object>|Object} [opts.auditor] - Checker inyectable (tests)
 * @returns {Promise<{checked:number, skipped:number, failed:number, repos:Array, warnings:string[]}>}
 */
export async function auditWorkspaceInformative(targetDir, opts = {}) {
  const summary = { checked: 0, skipped: 0, failed: 0, repos: [], warnings: [] };
  const projectsDir = path.join(targetDir, PROJECTS_DIR_REL);
  const checkFn = typeof opts.auditor === 'function' ? opts.auditor : (dir) => autonomyAuditor.check(dir);

  let entries;
  try {
    const st = fsNative.lstatSync(projectsDir);
    if (st.isSymbolicLink() || !st.isDirectory()) return summary;
    entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return summary;
    summary.warnings.push(`Auditoría informativa no disponible: ${err.message}`);
    return summary;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const repoDir = path.join(projectsDir, entry.name);
    try {
      // Sin node_modules => skip (no falso rojo en clones sin dependencias).
      if (!fsNative.existsSync(path.join(repoDir, 'node_modules'))) {
        summary.skipped++;
        summary.repos.push({ name: entry.name, status: 'skipped', reason: 'sin node_modules' });
        continue;
      }
      const res = await checkFn(repoDir);
      summary.checked++;
      const status = res && res.status ? res.status : 'warn';
      if (status === 'fail') summary.failed++;
      summary.repos.push({ name: entry.name, status });
    } catch (err) {
      summary.warnings.push(`Auditoría informativa de "${entry.name}" omitida: ${err.message}`);
    }
  }
  return summary;
}
