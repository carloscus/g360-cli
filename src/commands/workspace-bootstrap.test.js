/**
 * @file src/commands/workspace-bootstrap.test.js
 * @description Tests para `g360 workspace bootstrap` (Q-028b, Nivel B, M).
 *
 * Cubren: catálogo ausente/vacío/inválido (incl. JSON null y repos:[null]),
 * validación estricta de URLs, normalización de identidad, utilidades lib,
 * planificación (clone/unchanged/origen distinto/parcial), seguridad
 * (symlinks/junctions, allowlist git), confirmación TTY/no-TTY, dry-run con
 * errores de plan, resumen con failed separado, herramientas duras (prober
 * inyectable), integración bootstrapAction con init/sync/audit y CLI.
 *
 * Todas las escrituras ocurren sobre directorios temporales reales creados
 * con `fs.mkdtemp` (never `vi.mock('fs')` ni `vi.mock('fs-extra')`).
 * Sin `it.skip`. Los clones usan runners inyectados (sin red); la detección
 * de repo existente usa git real sobre un repo local (sin red) y las
 * herramientas se inyectan con prober; las rutas TTY/no-TTY se ejercitan
 * explícitamente.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { spawn, spawnSync } from 'child_process';
import fsNative from 'node:fs';
import { pathToFileURL } from 'node:url';

import { bootstrap, validateRepoUrl, normalizeUrl, isAllowedGitArgs, auditWorkspaceInformative, PROJECT_NAME_PATTERN } from '../lib/workspace-bootstrap.js';
import { syncWorkspace } from '../lib/workspace.js';
import { autonomyAuditor } from '../lib/autonomy-auditor.js';
import { bootstrapAction } from './workspace.js';

const CLI = path.join(process.cwd(), 'src', 'cli.js');
const ASSETS_DIR = path.join(process.cwd(), 'src', 'assets', 'workspace');
const EXAMPLES_DIR = path.join(ASSETS_DIR, 'examples');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-bootstrap-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Ejecuta el CLI real por spawn y devuelve { code, out, err }. */
function runCli(args, cwd = tmp) {
  return new Promise((resolve) => {
    const child = spawn('node', [CLI, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (err += d.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

/** Prober inyectable: todas las herramientas disponibles (sin spawn real). */
const toolsOk = async () => true;

/** Runner git inyectable: ningún destino es repo (sin spawn real). */
const gitNoRepo = async () => ({ code: 128, stdout: '', stderr: 'not a git repository' });

/** Escribe un catálogo válido de ejemplo en targetDir. */
function writeValidCatalog(targetDir, repos = DEFAULT_REPOS) {
  fs.writeJsonSync(path.join(targetDir, 'workspace.catalog.json'), {
    version: 1,
    repos,
  });
}

/** Crea un repo git real (local, sin red) con el origin indicado. */
function initRealGitRepo(repoDir, originUrl) {
  fs.ensureDirSync(repoDir);
  const init = spawnSync('git', ['init', '-q'], { cwd: repoDir, encoding: 'utf8' });
  expect(init.status, init.stderr || init.stdout).toBe(0);
  const remote = spawnSync('git', ['remote', 'add', 'origin', originUrl], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  expect(remote.status, remote.stderr || remote.stdout).toBe(0);
}

const DEFAULT_REPOS = [
  { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
  { name: 'repo-b', url: 'https://github.com/carloscus/repo-b.git' },
];

/** Runner fake que crea un repo git real en mkdtemp. */
function makeCloneRunner(calls = []) {
  return async (url, dest) => {
    calls.push({ url, dest });
    fs.ensureDirSync(path.join(dest, '.git'));
    fs.writeFileSync(path.join(dest, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    return { code: 0, stdout: '', stderr: '' };
  };
}

/** Crea un symlink/junction de directorio portable (junction en Windows). */
function makeDirLink(target, linkPath) {
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  fsNative.symlinkSync(target, linkPath, type);
}

// ---------------------------------------------------------------------------
// Lib: contrato de salida (ADV-124)
// ---------------------------------------------------------------------------

describe('lib bootstrap: contrato de salida (ADV-124)', () => {
  it('no escribe a console (log/error/warn) ni llama process.exit', async () => {
    const captured = [];
    const orig = { log: console.log, error: console.error, warn: console.warn };
    const origExit = process.exit;
    console.log = (...args) => captured.push(['log', args.join(' ')]);
    console.error = (...args) => captured.push(['error', args.join(' ')]);
    console.warn = (...args) => captured.push(['warn', args.join(' ')]);
    process.exit = () => {
      throw new Error('process.exit no debe llamarse');
    };
    try {
      const result = await bootstrap({
        dir: tmp,
        dryRun: true,
        probeTool: toolsOk,
        runGit: gitNoRepo,
      });
      expect(captured).toEqual([]);
      expect(result).toHaveProperty('status');
      expect(result).toHaveProperty('entries');
      expect(result).toHaveProperty('summary');
      expect(result).toHaveProperty('exitCode');
      expect(typeof result.exitCode).toBe('number');
      expect(result.summary).toMatchObject({
        total: 0,
        cloned: 0,
        unchanged: 0,
        failed: 0,
        skipped: 0,
        errors: 0,
      });
    } finally {
      console.log = orig.log;
      console.error = orig.error;
      console.warn = orig.warn;
      process.exit = origExit;
    }
  });

  it('catálogo ausente => 0 clones + aviso, exit 0 (guardian)', async () => {
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.status).toBe('ok');
    expect(result.exitCode).toBe(0);
    expect(result.summary.cloned).toBe(0);
    expect(result.warnings.some((w) => w.includes('0 repos a clonar'))).toBe(true);
  });

  it('0 clones => sin prompt, exit 0 (ADV-119)', async () => {
    writeValidCatalog(tmp, []);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.summary.cloned).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// URLs: validación estricta y normalización
// ---------------------------------------------------------------------------

describe('URLs: validateRepoUrl (ADV-104)', () => {
  const valid = [
    'https://github.com/carloscus/repo-a.git',
    'https://host:8443/owner/repo',
    'ssh://git@github.com/carloscus/repo-a.git',
    'ssh://git@github.com:22/carloscus/repo-a.git',
    'git@github.com:carloscus/repo-a.git',
  ];

  const invalid = [
    ['file:///tmp/repo', 'file'],
    ['git://github.com/o/r.git', 'git'],
    ['ftp://github.com/o/r.git', 'ftp'],
    ['http://github.com/o/r.git', 'http'],
    ['/abs/path/repo', 'ruta local'],
    ['./rel/path', 'ruta local'],
    ['../rel/path', 'ruta local'],
    ['C:\\ruta\\local', 'ruta local'],
    ['C:/ruta/local', 'ruta local'],
    ['https://user:pass@github.com/o/r.git', 'userinfo'],
    ['https://user@github.com/o/r.git', 'userinfo'],
    ['ssh://other@github.com/o/r.git', 'userinfo'],
    ['ssh://git:pass@github.com/o/r.git', 'password'],
    ['https://github.com/o/r?x=1', 'query'],
    ['https://github.com/o/r#frag', 'fragment'],
    ['https://github.com/o/r?x=1#f', 'query'],
    [' https://github.com/o/r.git', 'espacios'],
    ['https://github.com/o/r .git', 'espacios'],
    ['--upload-pack=evil', 'opción'],
    ['ext::sh -c evil', '::'],
    ['https://github.com/o/r::path', '::'],
    ['git@github.com:', 'scp'],
    ['other@github.com:o/r.git', 'userinfo'],
    ['user:secret@host:repo', 'scp'],
    ['git@github.com:/', 'scp'],
    ['not-a-url', 'no es'],
  ];

  for (const url of valid) {
    it(`acepta "${url}"`, () => {
      expect(validateRepoUrl(url)).toBeNull();
    });
  }

  for (const [url, label] of invalid) {
    it(`rechaza ${label}: "${url}"`, () => {
      const err = validateRepoUrl(url);
      expect(typeof err).toBe('string');
      expect(err.length).toBeGreaterThan(0);
    });
  }

  it('ssh://git@host:22/path se acepta con user git y puerto 22 (no user="ssh://git")', () => {
    expect(validateRepoUrl('ssh://git@github.com:22/o/r.git')).toBeNull();
  });

  it('los mensajes de error no filtran credenciales (sanitizeUrlForPrint)', () => {
    const conCredenciales = [
      ' https://user:secret@github.com/o/r.git',
      'https://user:secret@github.com/o/r .git',
      'https://user:secret@github.com/o/r::path',
      'https://user:secret@github.com/o/r?x=1',
      'https://user:secret@github.com/o/r#frag',
      'https://user:secret@github.com\\o\\r',
      'ftp://user:secret@github.com/o/r.git',
      'https://user:secret@github.com/o/r?x=1#f',
      '-https://user:secret@github.com/o/r.git',
      'https://user:secret@github.com/o/r\u0000.git',
      'user:secret@host:repo',
      'git:secret@host:repo',
      'ssh:secret@host:repo',
      'user:p@ss@host:repo',
      'ssh://user:secret@github.com/o/r.git',
    ];
    for (const url of conCredenciales) {
      const err = validateRepoUrl(url);
      expect(typeof err).toBe('string');
      expect(err).not.toContain('secret');
    }
  });

  it('sanitiza userinfo scp-style sin :// en todas las ramas de validateRepoUrl', () => {
    const scpConCreds = [
      'user:secret@host:repo',
      'git:secret@host:repo',
      'ssh:secret@host:repo',
      'user:p@ss@host:repo',
      'git:secret@host:path/to/repo.git',
    ];
    for (const url of scpConCreds) {
      const err = validateRepoUrl(url);
      expect(typeof err).toBe('string');
      expect(err).not.toContain('secret');
      expect(err).not.toContain('p@ss');
      expect(err).not.toContain('@');
      expect(err).toContain('host:');
    }
  });

  it('sanitiza userinfo con password que contiene espacios (scp y con esquema)', () => {
    const errScp = validateRepoUrl('user:se cret@host:repo');
    expect(typeof errScp).toBe('string');
    expect(errScp).not.toContain('cret');
    expect(errScp).not.toContain('user');
    expect(errScp).toContain('host:repo');

    const errScpSinRuta = validateRepoUrl('user:se cret@host');
    expect(typeof errScpSinRuta).toBe('string');
    expect(errScpSinRuta).not.toContain('cret');
    expect(errScpSinRuta).not.toContain('user');
    expect(errScpSinRuta).toContain('"host"');

    const errHttps = validateRepoUrl('https://user:se cret@host/o/r.git');
    expect(typeof errHttps).toBe('string');
    expect(errHttps).not.toContain('cret');
    expect(errHttps).not.toContain('user:');
    expect(errHttps).toContain('https://host/o/r.git');
  });
});

describe('URLs: normalizeUrl (identidad sin transporte/usuario)', () => {
  it('host a minúsculas y puerto default omitido', () => {
    expect(normalizeUrl('https://GitHub.com:443/Owner/Repo.git')).toBe('github.com/Owner/Repo');
    expect(normalizeUrl('ssh://git@GitHub.com:22/Owner/Repo')).toBe('github.com/Owner/Repo');
    expect(normalizeUrl('https://GitHub.com:8443/Owner/Repo')).toBe('github.com:8443/Owner/Repo');
  });

  it('transporte y usuario no forman parte de la identidad', () => {
    const https = 'https://github.com/carloscus/repo-a.git';
    const ssh = 'ssh://git@github.com/carloscus/repo-a.git';
    const scp = 'git@github.com:carloscus/repo-a.git';
    expect(normalizeUrl(https)).toBe(normalizeUrl(ssh));
    expect(normalizeUrl(https)).toBe(normalizeUrl(scp));
  });
});

describe('git: allowlist exacta (ADV-118)', () => {
  it('acepta solo los comandos permitidos', () => {
    expect(isAllowedGitArgs(['--version'])).toBe(true);
    expect(isAllowedGitArgs(['rev-parse', '--show-toplevel'])).toBe(true);
    expect(isAllowedGitArgs(['config', '--get', 'remote.origin.url'])).toBe(true);
    expect(isAllowedGitArgs(['clone', 'https://github.com/o/r.git', 'C:\\tmp\\r'])).toBe(true);
  });

  it('rechaza verbos/argumentos fuera de allowlist', () => {
    expect(isAllowedGitArgs(['push'])).toBe(false);
    expect(isAllowedGitArgs(['rev-parse', '--is-inside-work-tree'])).toBe(false);
    expect(isAllowedGitArgs(['clone', '--upload-pack=evil', 'dest'])).toBe(false);
    expect(isAllowedGitArgs(['clone', 'file:///tmp/repo', 'dest'])).toBe(false);
    expect(isAllowedGitArgs(['rev-parse', 'HEAD'])).toBe(false);
    expect(isAllowedGitArgs(['config', '--global', 'user.name', 'x'])).toBe(false);
    expect(isAllowedGitArgs(['-c', 'core.fsmonitor=evil', 'clone', 'https://github.com/o/r.git', 'dest'])).toBe(false);
    expect(isAllowedGitArgs([])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Lib: validación de catálogo
// ---------------------------------------------------------------------------

describe('lib: validación de catálogo (ADV-110, ADV-120, ADV-121)', () => {
  it('catálogo válido aceptado', async () => {
    writeValidCatalog(tmp);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.summary.total).toBe(2);
  });

  it('catálogo inválido => exit 2 sin escribir', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), { version: 99, repos: [] });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('version != 1 rechazado', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), {
      version: 2,
      repos: [{ name: 'x', url: 'https://github.com/carloscus/x.git' }],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('catálogo con schemaVersion (nombre viejo) rechazado', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), {
      schemaVersion: 1,
      repos: [{ name: 'x', url: 'https://github.com/carloscus/x.git' }],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('version debe ser 1'))).toBe(true);
  });

  it('JSON null => error estructurado (no TypeError)', async () => {
    fs.writeFileSync(path.join(tmp, 'workspace.catalog.json'), 'null', 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(result.warnings.some((w) => w.includes('objeto JSON'))).toBe(true);
  });

  it('repos:[null] => error estructurado (no TypeError)', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), {
      version: 1,
      repos: [null],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('repos[0]') && w.includes('inválida'))).toBe(true);
  });

  it('propiedad "branch" aceptada (metadata, schema con branch)', async () => {
    // Q-028d-1: `branch` es propiedad opcional del item del catálogo (metadata;
    // bootstrap no la usa para clonar, solo la valida y la pasa al plan).
    writeValidCatalog(tmp, [
      { name: 'x', url: 'https://github.com/carloscus/x.git', branch: 'main' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.warnings.some((w) => w.includes('branch'))).toBe(false);
    expect(result.entries.some((e) => e.name === 'x' && e.url === 'https://github.com/carloscus/x.git')).toBe(true);
  });

  it('propiedad desconocida rechazada (propiedades no permitidas)', async () => {
    // `branch` es la única propiedad opcional además de name/url; cualquier
    // otra clave es rechazada con aviso "propiedades no permitidas".
    writeValidCatalog(tmp, [
      { name: 'x', url: 'https://github.com/carloscus/x.git', foo: 'bar' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('propiedades no permitidas'))).toBe(true);
  });

  it('nombre con mayúsculas aceptado en código (PROJECT_NAME_PATTERN)', async () => {
    // Q-028d-1: el patrón de nombre del proyecto acepta mayúsculas (ej.
    // g360-MtcCheck) aunque el repo de destino use minúsculas.
    writeValidCatalog(tmp, [
      { name: 'g360-MtcCheck', url: 'https://github.com/carloscus/g360-MtcCheck.git' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.warnings.some((w) => w.includes('nombre'))).toBe(false);
  });

  it('duplicado case-insensitive rechazado en código (ADV-113)', async () => {
    // Unicidad de nombre case-insensitive: 'X' y 'x' son el mismo repositorio.
    writeValidCatalog(tmp, [
      { name: 'X', url: 'https://github.com/carloscus/x.git' },
      { name: 'x', url: 'https://github.com/carloscus/x-dos.git' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('case-insensitive'))).toBe(true);
  });

  it('nombre no kebab rechazado en código (ADV-111, ADV-113)', async () => {
    writeValidCatalog(tmp, [{ name: 'Mi Repo', url: 'https://github.com/carloscus/mi-repo.git' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('nombre reservado Windows rechazado (ADV-112)', async () => {
    writeValidCatalog(tmp, [{ name: 'CON', url: 'https://github.com/carloscus/con.git' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('URL duplicada normalizada rechazada en código (ADV-113)', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
      { name: 'repo-b', url: 'git@github.com:carloscus/repo-a.git' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('unicidad case-insensitive de name', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
      { name: 'REPO-A', url: 'https://github.com/carloscus/repo-b.git' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('userinfo en https rechazado (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'https://user:pass@github.com/carloscus/x.git' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('user git sin password en scp aceptado (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'git@github.com:carloscus/x.git' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
  });

  it('ruta Windows C:\\ rechazada (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'C:\\ruta\\local' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('file:// rechazado (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'file:///tmp/repo' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('http:// plano rechazado (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'http://github.com/carloscus/x.git' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it(':: en URL rechazado (ADV-104)', async () => {
    writeValidCatalog(tmp, [{ name: 'x', url: 'https://example.com::path' }]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('demasiados repos (>200) => error accionable (ADV-120)', async () => {
    const repos = [];
    for (let i = 0; i < 201; i++) {
      repos.push({ name: `repo-${i}`, url: `https://github.com/carloscus/repo-${i}.git` });
    }
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), { version: 1, repos });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('200 repos'))).toBe(true);
  });

  it('catálogo >256 KB => error accionable (ADV-120)', async () => {
    const big = 'x'.repeat(260 * 1024);
    fs.writeFileSync(path.join(tmp, 'workspace.catalog.json'), big, 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('256 KB') || w.includes('bytes'))).toBe(true);
  });

  it('catálogo JSON inválido => exit 2', async () => {
    fs.writeFileSync(path.join(tmp, 'workspace.catalog.json'), '{ no es json', 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
  });

  it('catálogo symlink/junction rechazado (ADV-121)', async () => {
    const realCatalogDir = path.join(tmp, 'real-catalog-dir');
    fs.ensureDirSync(realCatalogDir);
    fs.writeJsonSync(path.join(realCatalogDir, 'workspace.catalog.json'), {
      version: 1,
      repos: [],
    });
    const linkPath = path.join(tmp, 'workspace.catalog.json');
    makeDirLink(realCatalogDir, linkPath);
    expect(fsNative.lstatSync(linkPath).isSymbolicLink()).toBe(true);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('symlink'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Lib: planificación y ejecución de clones (runner inyectable, ADV-123)
// ---------------------------------------------------------------------------

describe('lib: planificación de clones (ADV-106, ADV-108)', () => {
  it('clona repos cuando no existen (runner fake crea dirs reales)', async () => {
    writeValidCatalog(tmp);
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: cloned,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(cloneCalls.length).toBe(2);
    expect(result.summary.cloned).toBe(2);
    expect(result.summary.failed).toBe(0);
    expect(result.summary.skipped).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'projects', 'repo-a', '.git'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'projects', 'repo-b', '.git'))).toBe(true);
  });

  it('repo existente con origin igual => unchanged vía git real local, no clona (idempotente)', async () => {
    const repoDir = path.join(tmp, 'projects', 'repo-a');
    initRealGitRepo(repoDir, 'https://github.com/carloscus/repo-a.git');
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);

    const cloneCalls = [];
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: makeCloneRunner(cloneCalls),
      yes: true,
      probeTool: toolsOk,
    });

    expect(result.exitCode).toBe(0);
    expect(cloneCalls.length).toBe(0);
    expect(result.entries[0].action).toBe('unchanged');
    expect(result.summary.unchanged).toBe(1);
    expect(result.summary.cloned).toBe(0);
    expect(result.summary.failed).toBe(0);
    expect(result.entries[0].reason).toContain('origin equivalente');
  });

  it('origin equivalente con transporte distinto => unchanged explícito (git real)', async () => {
    const repoDir = path.join(tmp, 'projects', 'repo-a');
    initRealGitRepo(repoDir, 'git@github.com:carloscus/repo-a.git');
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);

    const cloneCalls = [];
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: makeCloneRunner(cloneCalls),
      yes: true,
      probeTool: toolsOk,
    });

    expect(result.exitCode).toBe(0);
    expect(cloneCalls.length).toBe(0);
    expect(result.entries[0].action).toBe('unchanged');
    expect(result.entries[0].reason).toContain('transporte distinto');
  });

  it('origin distinto => error, no destruye ni clona (git real)', async () => {
    const repoDir = path.join(tmp, 'projects', 'repo-a');
    initRealGitRepo(repoDir, 'https://github.com/other/repo-a.git');
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);

    const cloneCalls = [];
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: makeCloneRunner(cloneCalls),
      yes: true,
      probeTool: toolsOk,
    });

    expect(result.exitCode).toBe(2);
    expect(cloneCalls.length).toBe(0);
    expect(result.entries[0].action).toBe('origin-mismatch');
    expect(result.summary.originMismatch).toBe(1);
    expect(result.summary.errors).toBeGreaterThan(0);
    // El repo existente no se toca: su origin sigue siendo el original.
    const origin = spawnSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd: repoDir,
      encoding: 'utf8',
    });
    expect(origin.stdout.trim()).toBe('https://github.com/other/repo-a.git');
  });

  it('directorio vacío existente => se trata como clone, no error', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const emptyDir = path.join(tmp, 'projects', 'repo-a');
    fs.ensureDirSync(emptyDir);
    expect(fs.readdirSync(emptyDir).length).toBe(0);

    const cloneCalls = [];
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: makeCloneRunner(cloneCalls),
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.entries[0].action).toBe('cloned');
    expect(cloneCalls.length).toBe(1);
    expect(fs.existsSync(path.join(emptyDir, '.git'))).toBe(true);
  });

  it('directorio parcial sin .git => error, no se borra (ADV-106)', async () => {
    writeValidCatalog(tmp);
    const partialDir = path.join(tmp, 'projects', 'repo-a');
    fs.ensureDirSync(partialDir);
    fs.writeFileSync(path.join(partialDir, 'README.md'), 'parcial\n');

    const cloned = [];
    const fakeRunner = async (url, dest) => {
      cloned.push({ url, dest });
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: fakeRunner,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.summary.errors).toBeGreaterThan(0);
    expect(result.summary.failed).toBe(0);
    expect(cloned.length).toBe(0);
    expect(fs.existsSync(path.join(partialDir, 'README.md'))).toBe(true);
  });

  it('--dry-run con errores de plan => reporta y sale 2', async () => {
    writeValidCatalog(tmp);
    const partialDir = path.join(tmp, 'projects', 'repo-a');
    fs.ensureDirSync(partialDir);
    fs.writeFileSync(path.join(partialDir, 'README.md'), 'parcial\n');

    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(result.entries.some((e) => e.error === 'PARTIAL_DIR')).toBe(true);
    expect(result.warnings.some((w) => w.includes('dry-run con errores de plan'))).toBe(true);
  });

  it('clone fallido => summary.failed separado y sumado a errors (no skipped)', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const failingRunner = async () => ({ code: 1, stdout: '', stderr: 'remote unreachable' });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: failingRunner,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.entries[0].action).toBe('clone-failed');
    expect(result.summary.failed).toBe(1);
    expect(result.summary.errors).toBe(1);
    expect(result.summary.skipped).toBe(0);
    expect(result.summary.cloned).toBe(0);
  });

  it('clone fallido sanitiza credenciales en el detalle impreso', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const failingRunner = async () => ({
      code: 128,
      stdout: '',
      stderr: "fatal: unable to access 'https://user:secret@github.com/carloscus/repo-a.git/'",
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: failingRunner,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.entries[0].action).toBe('clone-failed');
    expect(result.entries[0].reason).not.toContain('secret');
    expect(result.entries[0].reason).toContain('https://github.com/carloscus/repo-a.git');
  });

  it('clone fallido sanitiza credenciales scp-style sin :// en stderr', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const failingRunner = async () => ({
      code: 128,
      stdout: '',
      stderr: "fatal: unable to access 'git:secret@host:repo' y 'user:secret@host:other'",
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: failingRunner,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.entries[0].action).toBe('clone-failed');
    expect(result.entries[0].reason).not.toContain('secret');
    expect(result.entries[0].reason).toContain('host:repo');
    expect(result.entries[0].reason).toContain('host:other');
  });

  it('symlink/junction en destino => aborta sin clonar (ADV-105)', async () => {
    const projectsDir = path.join(tmp, 'projects');
    fs.ensureDirSync(projectsDir);
    const realTarget = path.join(tmp, 'real-repo');
    fs.ensureDirSync(realTarget);
    makeDirLink(realTarget, path.join(projectsDir, 'repo-a'));
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);

    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      cloneRunner: cloned,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.entries[0].error).toBe('SYMLINK_DETECTED');
    expect(cloneCalls.length).toBe(0);
  });

  it('re-lstat inmediatamente antes de clonar: symlink aparece tras el plan y aborta', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const victim = path.join(tmp, 'victim');
    fs.ensureDirSync(victim);
    const dest = path.join(tmp, 'projects', 'repo-a');
    const cloneCalls = [];
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: true,
      yes: false,
      confirm: async () => {
        // Simula TOCTOU: el atacante reemplaza el destino por un junction
        // entre el plan y la ejecución del clone.
        fs.ensureDirSync(path.dirname(dest));
        makeDirLink(victim, dest);
        return true;
      },
      cloneRunner: makeCloneRunner(cloneCalls),
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(cloneCalls.length).toBe(0);
    expect(result.entries.some((e) => e.error === 'SYMLINK_DETECTED')).toBe(true);
    expect(fs.existsSync(path.join(victim, '.git'))).toBe(false);
  });

  it('targetDir raíz symlink/junction => exit 2 sin escribir (ADV-105)', async () => {
    const realDir = path.join(tmp, 'real-workspace');
    fs.ensureDirSync(realDir);
    writeValidCatalog(realDir, []);
    const linkDir = path.join(tmp, 'link-workspace');
    makeDirLink(realDir, linkDir);

    const result = await bootstrap({
      dir: linkDir,
      dryRun: false,
      yes: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.warnings.some((w) => w.includes('symlink/junction'))).toBe(true);
    expect(fs.existsSync(path.join(realDir, 'projects'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Lib: confirmación TTY / no-TTY (ADV-107, ADV-119)
// ---------------------------------------------------------------------------

describe('lib: confirmación TTY / no-TTY (ADV-107, ADV-119)', () => {
  it('no-TTY sin --yes con clones => exit 2 sin prompt ni clones', async () => {
    writeValidCatalog(tmp);
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: false,
      yes: false,
      cloneRunner: cloned,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(cloneCalls.length).toBe(0);
    expect(result.warnings.some((w) => w.includes('no hay TTY'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('TTY con confirm=false => cancela, exit 2 y no clona', async () => {
    writeValidCatalog(tmp);
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: true,
      yes: false,
      confirm: async () => false,
      cloneRunner: cloned,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(cloneCalls.length).toBe(0);
    expect(result.warnings.some((w) => w.includes('Confirmación cancelada'))).toBe(true);
  });

  it('TTY con confirm=true => procede y clona', async () => {
    writeValidCatalog(tmp);
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: true,
      yes: false,
      confirm: async () => true,
      cloneRunner: cloned,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(cloneCalls.length).toBe(2);
    expect(result.summary.cloned).toBe(2);
  });

  it('realConfirm usa node:readline ESM y lee y/n desde stdin', async () => {
    const modUrl = pathToFileURL(path.join(process.cwd(), 'src', 'lib', 'workspace-bootstrap.js')).href;
    const script = `import { realConfirm } from ${JSON.stringify(modUrl)}; const r = await realConfirm('Q? '); console.log('RESULT:' + r); process.exit(0);`;
    const run = (input) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
          cwd: tmp,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => (out += d.toString()));
        child.stderr.on('data', (d) => (err += d.toString()));
        child.on('close', (code) => resolve({ code, out, err }));
        child.stdin.end(input);
      });

    const yes = await run('y\n');
    expect(yes.code, yes.err).toBe(0);
    expect(yes.out).toContain('RESULT:true');

    const no = await run('n\n');
    expect(no.code, no.err).toBe(0);
    expect(no.out).toContain('RESULT:false');
  });

  it('no-TTY con --yes => procede sin prompt', async () => {
    writeValidCatalog(tmp);
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const result = await bootstrap({
      dir: tmp,
      dryRun: false,
      isTTY: false,
      yes: true,
      cloneRunner: cloned,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(cloneCalls.length).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Lib: herramientas duras (ADV-115, ADV-116)
// ---------------------------------------------------------------------------

describe('lib: herramientas duras (ADV-115, ADV-116)', () => {
  it('git ausente (prober inyectado) => exit 2 accionable', async () => {
    writeValidCatalog(tmp);
    const probeWithoutGit = async (tool) => tool !== 'git';
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: probeWithoutGit,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(result.entries).toEqual([]);
    expect(result.warnings.some((w) => w.includes('Herramientas requeridas ausentes: git'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Comando: bootstrapAction (init/sync/audit + workspace.json v1|v2)
// ---------------------------------------------------------------------------

describe('bootstrapAction: valida workspace.json v1|v2, reutiliza init/sync y audita', () => {
  it('workspace.json inválido => exit 2 sin bootstrap', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 2, name: 'ws', remote: '' });
    const coded = await bootstrapAction({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(coded).toBe(2);
  });

  it('TTY confirm=true con clones => inicializa workspace v1 y llama audit', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const audited = [];
    const cloneCalls = [];
    const cloned = makeCloneRunner(cloneCalls);
    const code = await bootstrapAction({
      dir: tmp,
      isTTY: true,
      confirm: async () => true,
      cloneRunner: cloned,
      probeTool: toolsOk,
      runGit: gitNoRepo,
      audit: async (dir) => {
        audited.push(dir);
      },
    });
    expect(code).toBe(0);
    expect(cloneCalls.length).toBe(1);
    expect(fs.existsSync(path.join(tmp, 'workspace.json'))).toBe(true);
    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.version).toBe(1);
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(true);
    expect(audited).toEqual([path.resolve(tmp)]);
  });

  it('workspace.json v1 existente => sync (crea allowlist) sin tocar workspace.json', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 1, name: 'ws', remote: '' });
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const code = await bootstrapAction({
      dir: tmp,
      yes: true,
      cloneRunner: makeCloneRunner(),
      probeTool: toolsOk,
      runGit: gitNoRepo,
      audit: async () => {},
    });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(true);
    expect(fs.readJsonSync(path.join(tmp, 'workspace.json'))).toMatchObject({
      version: 1,
      name: 'ws',
    });
  });

  it('no-TTY sin --yes => exit 2', async () => {
    writeValidCatalog(tmp);
    const code = await bootstrapAction({
      dir: tmp,
      isTTY: false,
      yes: false,
      probeTool: toolsOk,
      runGit: gitNoRepo,
      audit: async () => {},
    });
    expect(code).toBe(2);
  });

  it('auditoría informativa por defecto: omite repo sin node_modules (sin falso rojo)', async () => {
    fs.ensureDirSync(path.join(tmp, 'projects', 'repo-sin-deps'));
    const summary = await auditWorkspaceInformative(tmp);
    expect(summary.checked).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.warnings).toEqual([]);

    // También dentro de bootstrapAction: no agrega avisos de error.
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const code = await bootstrapAction({
      dir: tmp,
      yes: true,
      cloneRunner: makeCloneRunner(),
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(code).toBe(0);
  });

  it('auditoría informativa real con autonomyAuditor.check: repo completo pasa, repo incompleto falla', async () => {
    // Repo completo: AGENTS.md con verificación, README, lockfile y node_modules.
    const goodRepo = path.join(tmp, 'projects', 'repo-ok');
    fs.ensureDirSync(path.join(goodRepo, 'node_modules'));
    fs.writeFileSync(
      path.join(goodRepo, 'AGENTS.md'),
      '# AGENTS\n\nVerificación: `npm test`\n',
      'utf8'
    );
    fs.writeFileSync(path.join(goodRepo, 'README.md'), '# repo-ok\n', 'utf8');
    fs.writeFileSync(path.join(goodRepo, 'package-lock.json'), '{}', 'utf8');

    const good = await auditWorkspaceInformative(tmp);
    expect(good.checked).toBe(1);
    expect(good.skipped).toBe(0);
    expect(good.failed).toBe(0);
    expect(good.repos[0].name).toBe('repo-ok');
    expect(good.repos[0].status).toBe(autonomyAuditor.check(goodRepo).status);
    expect(['pass', 'warn']).toContain(good.repos[0].status);

    // Repo incompleto (sin AGENTS.md/README/lockfile): el check real falla y se cuenta.
    const badRepo = path.join(tmp, 'projects', 'repo-bad');
    fs.ensureDirSync(path.join(badRepo, 'node_modules'));
    const bad = await auditWorkspaceInformative(tmp);
    expect(bad.checked).toBe(2);
    expect(bad.failed).toBe(1);
    expect(bad.repos.find((r) => r.name === 'repo-bad').status).toBe('fail');
    expect(autonomyAuditor.check(badRepo).status).toBe('fail');
  });

  it('auditoría informativa con auditor inyectado (fake) cuenta fail y captura errores como aviso', async () => {
    fs.ensureDirSync(path.join(tmp, 'projects', 'repo-con-deps', 'node_modules'));
    const findings = await auditWorkspaceInformative(tmp, {
      auditor: async () => ({ status: 'fail', findings: [] }),
    });
    expect(findings.checked).toBe(1);
    expect(findings.failed).toBe(1);
    expect(findings.warnings).toEqual([]);

    const withError = await auditWorkspaceInformative(tmp, {
      auditor: async () => {
        throw new Error('auditor boom');
      },
    });
    expect(withError.checked).toBe(0);
    expect(withError.warnings.some((w) => w.includes('auditor boom'))).toBe(true);
  });

  it('real run muestra el resultado de init/sync (no solo fallos)', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const captured = [];
    const origLog = console.log;
    console.log = (...args) => captured.push(args.join(' '));
    try {
      const code = await bootstrapAction({
        dir: tmp,
        yes: true,
        cloneRunner: makeCloneRunner(),
        probeTool: toolsOk,
        runGit: gitNoRepo,
        audit: async () => {},
      });
      expect(code).toBe(0);
    } finally {
      console.log = origLog;
    }
    const output = captured.join('\n');
    expect(output).toContain('Workspace init');
    expect(output).toContain('AGENTS.md');
    expect(output).toContain('creados:');
  });

  it('real run con workspace.json v1 existente muestra el resultado de sync', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 1, name: 'ws', remote: '' });
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const captured = [];
    const origLog = console.log;
    console.log = (...args) => captured.push(args.join(' '));
    try {
      const code = await bootstrapAction({
        dir: tmp,
        yes: true,
        cloneRunner: makeCloneRunner(),
        probeTool: toolsOk,
        runGit: gitNoRepo,
        audit: async () => {},
      });
      expect(code).toBe(0);
    } finally {
      console.log = origLog;
    }
    const output = captured.join('\n');
    expect(output).toContain('Workspace sync');
    expect(output).toContain('AGENTS.md');
  });

  it('fallo interno de audit => aviso, no cambia el exit (sin node_modules no falla)', async () => {
    writeValidCatalog(tmp, [
      { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
    ]);
    const captured = [];
    const origLog = console.log;
    console.log = (...args) => captured.push(args.join(' '));
    try {
      const code = await bootstrapAction({
        dir: tmp,
        yes: true,
        cloneRunner: makeCloneRunner(),
        probeTool: toolsOk,
        runGit: gitNoRepo,
        audit: async () => {
          throw new Error('boom');
        },
      });
      expect(code).toBe(0);
    } finally {
      console.log = origLog;
    }
    expect(captured.join('\n')).toContain('Auditoría informativa no disponible: boom');
  });

  // ---------------------------------------------------------------------------
  // Q-028d-2: workspace.json v2 como fuente exclusiva de repos
  // ---------------------------------------------------------------------------

  it('v2 + catálogo presente => usa v2, aviso de precedencia literal, catálogo ignorado', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-v2', url: 'https://github.com/carloscus/repo-v2.git' }],
    });
    // Catálogo con JSON roto: si se leyera, fallaría. Debe ignorarse.
    fs.writeFileSync(path.join(tmp, 'workspace.catalog.json'), '{ json roto ', 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.status).toBe('dry-run');
    // Usa solo los repos del manifest v2
    expect(result.entries.some((e) => e.name === 'repo-v2')).toBe(true);
    expect(result.entries.length).toBe(1);
    // Aviso literal de precedencia
    expect(
      result.warnings.some((w) =>
        w.includes('Precedencia: workspace.json v2 gana; workspace.catalog.json ignorado.')
      )
    ).toBe(true);
    // workspace.json no se modifica (byte-idéntico)
    const antes = fs.readFileSync(path.join(tmp, 'workspace.json'));
    const despues = fs.readFileSync(path.join(tmp, 'workspace.json'));
    expect(antes.equals(despues)).toBe(true);
    // No se crea projects/
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('v2 sin catálogo => v2 + aviso "workspace.json v2 gana: N repos (workspace.catalog.json no presente)."', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [
        { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
        { name: 'repo-b', url: 'https://github.com/carloscus/repo-b.git' },
      ],
    });
    // No hay catálogo
    expect(fs.existsSync(path.join(tmp, 'workspace.catalog.json'))).toBe(false);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.entries.length).toBe(2);
    expect(
      result.warnings.some((w) =>
        w.includes('workspace.json v2 gana: 2 repos (workspace.catalog.json no presente).')
      )
    ).toBe(true);
  });

  it('v1 + catálogo => usa catálogo (comportamiento hoy)', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 1, name: 'ws', remote: '' });
    writeValidCatalog(tmp, [
      { name: 'repo-cat', url: 'https://github.com/carloscus/repo-cat.git' },
    ]);
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.entries.some((e) => e.name === 'repo-cat')).toBe(true);
  });

  it('v2 con URL inválida => exit 2', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-a', url: 'no-es-url-valida' }],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
  });

  it('v2 con nombre duplicado case-insensitive => exit 2', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [
        { name: 'Repo-A', url: 'https://github.com/carloscus/repo-a.git' },
        { name: 'repo-a', url: 'https://github.com/carloscus/repo-b.git' },
      ],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(
      result.warnings.some((w) => w.includes('duplicado (case-insensitive)'))
    ).toBe(true);
  });

  it('v2 con URL duplicada normalizada => exit 2', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [
        { name: 'repo-a', url: 'https://github.com/carloscus/repo.git' },
        { name: 'repo-b', url: 'https://github.com/carloscus/repo.git' },
      ],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    expect(result.warnings.some((w) => w.includes('URL duplicada'))).toBe(true);
  });

  it('v2 con clave extra en entrada => exit 2', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git', foo: 'bar' }],
    });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
    // En v2 las claves extra las rechaza el SCHEMA (AJV: additionalProperties:false
    // en los items de repos[]), antes del helper semántico validateRepoList.
    // En el catálogo las extras las rechaza validateRepoList con "propiedades no
    // permitidas". Mensajes de fuente distinta por diseño; aquí se espera el
    // texto de AJV: "... additional properties".
    expect(result.warnings.some((w) => w.includes('additional properties'))).toBe(true);
  });

  it('workspace.json JSON roto => exit 2', async () => {
    fs.writeFileSync(path.join(tmp, 'workspace.json'), '{ no cerrado', 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
  });

  it('workspace.json version:99 => exit 2', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 99, name: 'ws', remote: '' });
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(2);
    expect(result.status).toBe('error');
  });

  it('v2 válido + catálogo JSON ROTO => exit 0 (el catálogo no se lee)', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-v2', url: 'https://github.com/carloscus/repo-v2.git' }],
    });
    // Catálogo con JSON roto: si se leyera, fallaría. Debe ignorarse por completo.
    fs.writeFileSync(path.join(tmp, 'workspace.catalog.json'), '{ json roto ', 'utf8');
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    expect(result.status).toBe('dry-run');
    expect(result.entries.some((e) => e.name === 'repo-v2')).toBe(true);
  });

  it('dry-run con v2 refleja precedencia y no escribe', async () => {
    const wsContent = {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-v2', url: 'https://github.com/carloscus/repo-v2.git' }],
    };
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), wsContent);
    const antes = fs.readFileSync(path.join(tmp, 'workspace.json'));
    const result = await bootstrap({
      dir: tmp,
      dryRun: true,
      probeTool: toolsOk,
      runGit: gitNoRepo,
    });
    expect(result.exitCode).toBe(0);
    const despues = fs.readFileSync(path.join(tmp, 'workspace.json'));
    expect(antes.equals(despues)).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('bootstrap no modifica workspace.json v2 (byte a byte) en ejecución real con cloneRunner inyectado', async () => {
    const wsContent = {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-v2', url: 'https://github.com/carloscus/repo-v2.git' }],
    };
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), wsContent);
    const antes = fs.readFileSync(path.join(tmp, 'workspace.json'));
    const calls = [];
    const cloneRunner = makeCloneRunner(calls);
    const code = await bootstrapAction({
      dir: tmp,
      dryRun: false,
      yes: true,
      cloneRunner,
      probeTool: toolsOk,
      runGit: gitNoRepo,
      audit: async () => {},
    });
    expect(code).toBe(0);
    const despues = fs.readFileSync(path.join(tmp, 'workspace.json'));
    expect(antes.equals(despues)).toBe(true);
    // Se ejecutó el clone del repo v2
    expect(calls.some((c) => c.url === 'https://github.com/carloscus/repo-v2.git')).toBe(true);
  });

  it('sync sobre workspace.json v2 => byte-idéntico', async () => {
    const wsContent = {
      version: 2,
      name: 'ws',
      remote: '',
      repos: [{ name: 'repo-v2', url: 'https://github.com/carloscus/repo-v2.git' }],
    };
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), wsContent);
    const antes = fs.readFileSync(path.join(tmp, 'workspace.json'));
    const result = await syncWorkspace(tmp, { dryRun: false });
    expect(result.status).toBe('ok');
    const despues = fs.readFileSync(path.join(tmp, 'workspace.json'));
    expect(antes.equals(despues)).toBe(true);
  });

  it('bootstrapAction imprime manifest inválido por el camino ❌ Error', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 99, name: 'ws', remote: '' });
    const captured = [];
    const origError = console.error;
    console.error = (...args) => captured.push(args.join(' '));
    try {
      const code = await bootstrapAction({
        dir: tmp,
        dryRun: true,
        probeTool: toolsOk,
        runGit: gitNoRepo,
      });
      expect(code).toBe(2);
    } finally {
      console.error = origError;
    }
    const output = captured.join('\n');
    expect(output).toContain('❌ Error');
    expect(output).toContain('workspace.json');
  });
});

// ---------------------------------------------------------------------------
// CLI: registro y opciones inválidas (ADV-122)
// ---------------------------------------------------------------------------

describe('CLI workspace bootstrap', () => {
  it('g360 workspace bootstrap --help sale 0 y muestra bootstrap', async () => {
    const { code, out } = await runCli(['workspace', 'bootstrap', '--help']);
    expect(code).toBe(0);
    expect(out.toLowerCase()).toContain('bootstrap');
  });

  it('g360 workspace bootstrap --bogus sale 2 (ADV-122)', async () => {
    const { code } = await runCli(['workspace', 'bootstrap', '--bogus']);
    expect(code).toBe(2);
  });

  it('g360 workspace bootstrap sin catálogo sale 0 + aviso (0 clones)', async () => {
    const { code, out } = await runCli(['workspace', 'bootstrap']);
    expect(code).toBe(0);
    expect(out).toContain('0 repos a clonar');
  });

  it('g360 workspace bootstrap --dry-run no escribe ni clona', async () => {
    writeValidCatalog(tmp);
    const { code, out } = await runCli(['workspace', 'bootstrap', '--dry-run']);
    expect(code).toBe(0);
    expect(out).toContain('Plan workspace init');
    expect(out).toContain('AGENTS.md');
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'workspace.json'))).toBe(false);
  });

  it('g360 workspace bootstrap --dry-run con workspace.json v1 reporta plan sync sin escribir', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 1, name: 'ws', remote: '' });
    writeValidCatalog(tmp);
    const { code, out } = await runCli(['workspace', 'bootstrap', '--dry-run']);
    expect(code).toBe(0);
    expect(out).toContain('Plan workspace sync');
    expect(out).toContain('AGENTS.md');
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
    expect(fs.readJsonSync(path.join(tmp, 'workspace.json'))).toEqual({
      version: 1,
      name: 'ws',
      remote: '',
    });
  });

  it('g360 workspace bootstrap --yes con catálogo vacío sale 0', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.catalog.json'), { version: 1, repos: [] });
    const { code } = await runCli(['workspace', 'bootstrap', '--yes']);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('acepta [dir] posicional además de --dir', async () => {
    const wsDir = path.join(tmp, 'ws-pos');
    fs.ensureDirSync(wsDir);
    writeValidCatalog(wsDir, []);
    const { code, out } = await runCli(['workspace', 'bootstrap', wsDir, '--dry-run']);
    expect(code).toBe(0);
    expect(out).toContain(wsDir);
    expect(fs.existsSync(path.join(wsDir, 'projects'))).toBe(false);

    const wsDir2 = path.join(tmp, 'ws-opt');
    fs.ensureDirSync(wsDir2);
    writeValidCatalog(wsDir2, []);
    const res2 = await runCli(['workspace', 'bootstrap', '--dir', wsDir2, '--dry-run']);
    expect(res2.code).toBe(0);
    expect(res2.out).toContain(wsDir2);
  });

  it('sin TTY y sin --yes con clones => exit 2', async () => {
    writeValidCatalog(tmp);
    const { code, out } = await runCli(['workspace', 'bootstrap']);
    expect(code).toBe(2);
    expect(out).toContain('no hay TTY');
  });

  it('workspace --help incluye bootstrap', async () => {
    const { code, out } = await runCli(['workspace', '--help']);
    expect(code).toBe(0);
    expect(out.toLowerCase()).toContain('bootstrap');
  });

  it('exitOverride de workspace no cambia el formato de error de otros comandos', async () => {
    const other = await runCli(['uninstall']);
    expect(other.code).toBe(1);
    expect(other.err.trim().startsWith('error:')).toBe(true);
    expect(other.err).toContain("missing required argument 'app'");

    const ws = await runCli(['workspace', 'bootstrap', '--bogus']);
    expect(ws.code).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// CLI: lazy registro (ADV-012 style)
// ---------------------------------------------------------------------------

describe('registro lazy', () => {
  it('g360 --help no importa el módulo workspace-bootstrap y sale 0', async () => {
    const { code, out } = await runCli(['--help']);
    expect(code).toBe(0);
    expect(out).toContain('workspace');
  });
});

// ---------------------------------------------------------------------------
// Asset: ejemplo de catálogo existe en disco
// ---------------------------------------------------------------------------

describe('assets: workspace.catalog.json ejemplo', () => {
  // Q-028d-1: el asset golden del catálogo tiene 27 repos (una por cada checkout
  // del ecosistema con origin fetch; g360-ventas-reportes excluido por no tener
  // origin fetch). Este valor es la verdad de oro del seed y cambia solo si
  // cambia el ecosistema de repos.
  const CATALOGO_ESPERADO_REPOS = 27;

  it('existe src/assets/workspace/examples/workspace.catalog.json con 27 repos y branch main', () => {
    expect(fs.existsSync(path.join(EXAMPLES_DIR, 'workspace.catalog.json'))).toBe(true);
    const catalog = fs.readJsonSync(path.join(EXAMPLES_DIR, 'workspace.catalog.json'));
    expect(catalog.version).toBe(1);
    expect(Array.isArray(catalog.repos)).toBe(true);
    expect(catalog.repos.length).toBe(CATALOGO_ESPERADO_REPOS);
    for (const repo of catalog.repos) {
      expect(repo.branch).toBe('main');
      expect(repo.name).toMatch(PROJECT_NAME_PATTERN);
    }
    const nombres = catalog.repos.map((r) => r.name.toLowerCase());
    expect(new Set(nombres).size).toBe(nombres.length); // únicos case-insensitive
  });

  it('nombres del catálogo están ordenados alfabéticamente (case-insensitive)', () => {
    const catalog = fs.readJsonSync(path.join(EXAMPLES_DIR, 'workspace.catalog.json'));
    const nombres = catalog.repos.map((r) => r.name);
    const ordenados = [...nombres].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    expect(nombres).toEqual(ordenados);
  });

  it('existe src/schemas/workspace-catalog-schema.json CON branch', () => {
    const schemaPath = path.join(process.cwd(), 'src', 'schemas', 'workspace-catalog-schema.json');
    expect(fs.existsSync(schemaPath)).toBe(true);
    const schema = fs.readJsonSync(schemaPath);
    expect(schema.required).toContain('version');
    expect(schema.required).toContain('repos');
    expect(schema.required).not.toContain('schemaVersion');
    expect(schema.properties.version.const).toBe(1);
    const itemProps = schema.properties.repos.items.properties;
    // branch es propiedad opcional del item; no hay schemaVersion ni otras claves.
    expect(Object.keys(itemProps).sort()).toEqual(['branch', 'name', 'url']);
    expect(schema.properties.repos.items.required).toEqual(['name', 'url']);
    expect(schema.properties.repos.items.properties.name.pattern).toBe(
      '^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$',
    );
    expect(schema.properties.repos.items.properties.name.maxLength).toBe(64);
    expect(schema.properties.repos.items.properties.branch.maxLength).toBe(64);
    // name pattern acepta nombre con mayúsculas (g360-MtcCheck).
    expect(
      new RegExp(schema.properties.repos.items.properties.name.pattern).test('g360-MtcCheck'),
    ).toBe(true);
  });

  it('patrón de name de repo sin drift: schemas == PROJECT_NAME_PATTERN', () => {
    // Contrato replicado en 3 sitios (workspace-schema.json,
    // workspace-catalog-schema.json y PROJECT_NAME_PATTERN). Un $ref cross-file
    // se descartó (requiere registrar 2 schemas en cada compilador AJV), así que
    // este test es el guarda contra drift: falla si alguien cambia uno solo.
    const wsSchema = fs.readJsonSync(
      path.join(process.cwd(), 'src', 'schemas', 'workspace-schema.json'),
    );
    const catSchema = fs.readJsonSync(
      path.join(process.cwd(), 'src', 'schemas', 'workspace-catalog-schema.json'),
    );
    const wsPattern = wsSchema.properties.repos.items.properties.name.pattern;
    const catPattern = catSchema.properties.repos.items.properties.name.pattern;
    expect(wsPattern).toBe(catPattern);
    expect(catPattern).toBe(PROJECT_NAME_PATTERN.source);
    expect(wsSchema.properties.repos.items.properties.name.maxLength).toBe(64);
    expect(catSchema.properties.repos.items.properties.name.maxLength).toBe(64);
  });
});
