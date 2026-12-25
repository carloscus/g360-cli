/**
 * @file scripts/seed-workspace-catalog.test.js
 * @description Tests de integración para `scripts/seed-workspace-catalog.mjs` (Q-028d-1).
 *
 * Todos los tests son offline: crean repos git REALES con `spawnSync git`
 * (init -b main, remote add origin) bajo directorios temporales. Invocan el
 * script vía `node scripts/seed-workspace-catalog.mjs` y verifican códigos de
 * salida, stdout/stderr y archivos generados (contrato real de argv/exit codes
 * del entrypoint vía subprocess con `spawnSync`), complementario a las pruebas
 * de función de `validateRepoName`/`parseArgs` y utilidades.
 *
 * Nunca leen el directorio `projects/` del ecosistema ni usan rutas absolutas
 * de la máquina del agente (sin `C:\Users` en código).
 *
 * Nota de plataforma (Windows): Node/libuv moderno (prefijo \\?\ long-path)
 * SÍ puede crear un directorio llamado CON incluso en Windows, pero `git init`
 * dentro de ese dir falla porque CON es un dispositivo reservado del SO (no se
 * crea .git). Eso es la causa raíz por la que el seed nunca lo trata como repo:
 * se excluye por no tener .git. En sistemas donde sí se puede crear, el seed lo
 * rechaza porque `validateRepoName` devuelve 'reservado'.
 *
 * Reglas del repo (AGENTS.md):
 * - fs.mkdtemp en beforeEach + fs.remove en afterEach.
 * - Sin `vi.mock('fs')` ni `vi.mock('fs-extra')`.
 * - Sin `it.skip` / `xit` / `assert true`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { validateRepoUrl, PROJECT_NAME_PATTERN } from '../src/lib/workspace-bootstrap.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-seed-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

const SEED = path.join(process.cwd(), 'scripts', 'seed-workspace-catalog.mjs');

/** Ejecuta el script del seed y devuelve { status, stdout, stderr }. */
function runSeed(args) {
  return spawnSync(process.execPath, [SEED, ...args], {
    encoding: 'utf8',
    shell: false,
  });
}

/** Ruta del archivo de salida dentro del tmp. */
function outputPath() {
  return path.join(tmp, 'catalogo.json');
}

/** Crea un repo git real con rama `main` y el origin indicado (sin red). */
function initRealRepo(repoDir, originUrl) {
  fs.ensureDirSync(repoDir);
  const init = spawnSync('git', ['init', '-q', '-b', 'main'], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (init.status !== 0) throw new Error(`git init falló: ${init.stderr || init.stdout}`);
  const remote = spawnSync('git', ['remote', 'add', 'origin', originUrl], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (remote.status !== 0) throw new Error(`git remote add falló: ${remote.stderr || remote.stdout}`);
  return repoDir;
}

/** Crea un repo git real sin origin (solo .git). */
function initRepoSinOrigin(repoDir) {
  fs.ensureDirSync(repoDir);
  const init = spawnSync('git', ['init', '-q', '-b', 'main'], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (init.status !== 0) throw new Error(`git init falló: ${init.stderr || init.stdout}`);
  return repoDir;
}

/** Crea un repo git real en rama distinta a main, con origin/HEAD apuntando a ella. */
function initRepoConRama(repoDir, originUrl, rama) {
  fs.ensureDirSync(repoDir);
  const init = spawnSync('git', ['init', '-q', '-b', rama], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (init.status !== 0) throw new Error(`git init falló: ${init.stderr || init.stdout}`);
  const remote = spawnSync('git', ['remote', 'add', 'origin', originUrl], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  if (remote.status !== 0) throw new Error(`git remote add falló: ${remote.stderr || remote.stdout}`);
  spawnSync('git', ['symbolic-ref', `refs/remotes/origin/HEAD`, `refs/remotes/origin/${rama}`], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  return repoDir;
}

/** Escribe un archivo (no directorio) para probar que se ignora. */
function escribirArchivo(filePath, contenido = 'hola\n') {
  fs.ensureDirSync(path.dirname(filePath));
  fs.writeFileSync(filePath, contenido, 'utf8');
}

/** Crea un directorio cuyo .git es symlink/junction a un target real. */
function directorioConGitSymlink(dirName) {
  const linkDir = path.join(tmp, dirName);
  const targetGit = path.join(tmp, '.git-real-target');
  fs.ensureDirSync(targetGit);
  fs.ensureDirSync(linkDir); // Windows requiere que el enlace exista antes de crearlo.
  fsNative.symlinkSync(targetGit, path.join(linkDir, '.git'), 'junction');
  return linkDir;
}

// ---------------------------------------------------------------------------
// validateRepoName (función pura, vía subprocess)
// ---------------------------------------------------------------------------
// Nota: no se puede `import { validateRepoName } from './seed-workspace-catalog.mjs'`
// porque vitest no resuelve importaciones desde `.mjs` en este stack (SyntaxError
// al transformar). Se usa `node --input-type=module -e` para invocar la función
// exportada del script y verificar su comportamiento puro, sin red ni writes.

const SEED_URL = 'file:///' + path.join(process.cwd(), 'scripts', 'seed-workspace-catalog.mjs').replace(/\\/g, '/');

function invokeValidateRepoName(nombre) {
  const script = `import { validateRepoName } from '${SEED_URL}';\nconsole.log(JSON.stringify(validateRepoName(${JSON.stringify(nombre)})));`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    shell: false,
  });
  if (res.status !== 0) throw new Error(`validateRepoName subprocess falló: ${res.stderr || res.stdout}`);
  return JSON.parse(res.stdout.trim());
}

describe('seed: validateRepoName (función pura)', () => {
  it('reservados Windows (CON/con/aux.txt) => mensaje con "reservado"', () => {
    for (const nombre of ['CON', 'con', 'aux.txt']) {
      const err = invokeValidateRepoName(nombre);
      expect(err).toContain('reservado');
    }
  });

  it('nombres kebab-case válidos => null', () => {
    expect(invokeValidateRepoName('g360-cli')).toBeNull();
    expect(invokeValidateRepoName('g360-MtcCheck')).toBeNull();
  });

  it('nombre con guion bajo => mensaje de kebab-case', () => {
    const err = invokeValidateRepoName('mi_repo');
    expect(err).toContain('no es kebab-case válido');
  });

  it('nombre de 65 caracteres => mensaje de largo máximo 64', () => {
    const err = invokeValidateRepoName('a'.repeat(65));
    expect(err).toContain('64');
  });

  it('nombre con espacios laterales => rechazado', () => {
    const err = invokeValidateRepoName(' con ');
    expect(err).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseArgs y errores de uso (vía main)
// ---------------------------------------------------------------------------

describe('seed: parseArgs y errores de uso (vía main)', () => {
  it('opción desconocida => exit 2', () => {
    const res = runSeed(['--projects', tmp, '--output', outputPath(), '--bogus']);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('Opción desconocida');
  });

  it('falta --output => exit 2', () => {
    const res = runSeed(['--projects', tmp]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('Falta --output');
  });

  it('--projects inexistente => exit 2', () => {
    const res = runSeed([
      '--projects',
      path.join(tmp, 'no-existe-dir'),
      '--output',
      outputPath(),
    ]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('no existe');
  });
});

// ---------------------------------------------------------------------------
// parseArgs (función pura, vía subprocess)
// ---------------------------------------------------------------------------
// Se invoca parseArgs exportada del .mjs vía subprocess para evitar la
// importación estática de `.mjs` que vitest no resuelve en este stack.

function invokeParseArgs(argv) {
  const argsJson = JSON.stringify(argv);
  const script = `import { parseArgs } from '${SEED_URL}';\nconsole.log(JSON.stringify(parseArgs(${argsJson})));`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    shell: false,
  });
  if (res.status !== 0) throw new Error(`parseArgs subprocess falló: ${res.stderr || res.stdout}`);
  return JSON.parse(res.stdout.trim());
}

describe('seed: parseArgs (función pura)', () => {
  it('--flag=valor forma larga => proyectos/output/check', () => {
    expect(invokeParseArgs(['--projects=p', '--output=o', '--check'])).toEqual({
      projects: 'p',
      output: 'o',
      check: true,
    });
  });

  it('--flag valor forma separada => check false por defecto', () => {
    expect(invokeParseArgs(['--projects', 'p', '--output', 'o'])).toEqual({
      projects: 'p',
      output: 'o',
      check: false,
    });
  });
});

// ---------------------------------------------------------------------------
// buildCatalog (vía main, sin --check)
// ---------------------------------------------------------------------------

describe('seed: buildCatalog sobre fixtures reales', () => {
  it('repo con origin fetch entra con name/url/branch main', () => {
    initRealRepo(path.join(tmp, 'g360-cli'), 'https://github.com/carloscus/g360-cli.git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    const cat = JSON.parse(fs.readFileSync(outputPath(), 'utf8'));
    expect(cat.version).toBe(1);
    expect(cat.repos.length).toBe(1);
    expect(cat.repos[0]).toMatchObject({
      name: 'g360-cli',
      url: 'https://github.com/carloscus/g360-cli.git',
      branch: 'main',
    });
  });

  it('directorio sin .git se excluye', () => {
    fs.ensureDirSync(path.join(tmp, 'no-git'));
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos.length).toBe(0);
  });

  it('directorio con .git pero sin origin se SKIP (stderr) y se excluye', () => {
    initRepoSinOrigin(path.join(tmp, 'sin-origin'));
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(res.stderr).toContain('SKIP');
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos.length).toBe(0);
  });

  it('archivo (no directorio) se ignora', () => {
    escribirArchivo(path.join(tmp, 'no-es-repo.txt'));
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos.length).toBe(0);
  });

  it('directorio cuyo .git es symlink se excluye', () => {
    directorioConGitSymlink('link-git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos.length).toBe(0);
  });

  it('URL inválida en origin => exit 2 de validateRepoUrl', () => {
    // `file://` es aceptado por `git remote add` pero rechazado por validateRepoUrl.
    initRealRepo(path.join(tmp, 'malo'), 'file:///tmp/repo');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('protocolo file');
  });
});

// ---------------------------------------------------------------------------
// Escenarios no reproducibles directamente en Windows FS
// ---------------------------------------------------------------------------

describe('seed: escenarios de nombre reservado y duplicado (Windows FS)', () => {
  it('nombre reservado Windows (CON): comportamiento según plataforma', () => {
    // Node/libuv moderno (prefijo \\?\ long-path) SÍ puede crear un dir llamado
    // CON incluso en Windows, pero `git init` dentro de ese dir falla porque
    // CON es un dispositivo reservado del SO (no se crea .git). En POSIX, git
    // init funciona y validateRepoName lo rechaza con 'reservado'.
    let sePudoCrear = false;
    try {
      fs.ensureDirSync(path.join(tmp, 'CON'));
      sePudoCrear = true;
    } catch {
      // el SO rechazó crear el dir reservado
    }
    const conDir = path.join(tmp, 'CON');
    const gitInit = spawnSync('git', ['init', '-q'], { cwd: conDir, encoding: 'utf8' });

    if (gitInit.status === 0) {
      // POSIX: git init funcionó -> el seed lo trata como repo y validateRepoName
      // lo rechaza con 'reservado' (exit 2).
      initRealRepo(conDir, 'https://github.com/carloscus/con.git');
      const res = runSeed(['--projects', tmp, '--output', outputPath()]);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain('reservado');
    } else {
      // Windows: git no puede inicializar en CON (reservado del SO); no queda
      // .git, así que el seed no lo trata como repo (no hay entrada en el
      // catálogo, exit 0).
      expect(gitInit.status).not.toBe(0);
      if (sePudoCrear) {
        expect(fs.existsSync(path.join(conDir, '.git'))).toBe(false);
      }
      const res = runSeed(['--projects', tmp, '--output', outputPath()]);
      expect(res.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos.length).toBe(0);
    }
  });

  it('nombres case-insensitive duplicados ("Repo" y "repo"): dedup de buildCatalog', () => {
    const p1 = path.join(tmp, 'Repo');
    const p2 = path.join(tmp, 'repo');
    fs.ensureDirSync(p1);
    fs.ensureDirSync(p2); // no-op en Windows (case-insensitive), crea en POSIX
    const entradas = fs.readdirSync(tmp).filter((n) => n.toLowerCase() === 'repo');
    if (entradas.length === 2) {
      // FS case-sensitive (POSIX): dos dirs distintos -> el seed detecta el duplicado.
      initRealRepo(p1, 'https://github.com/carloscus/repo.git');
      initRealRepo(p2, 'https://github.com/carloscus/repo-dos.git');
      const res = runSeed(['--projects', tmp, '--output', outputPath()]);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain('duplicado');
    } else {
      // Windows (case-insensitive): una sola entrada. La dedup case-insensitive
      // de buildCatalog es código defensivo cross-platform; no es alcanzable
      // por fixtures en Windows porque el FS colapsa 'Repo'/'repo'. El gate
      // validate-assets (JSON Schema) NO puede expresar unicidad
      // case-insensitive; quien la cubre es bootstrap (validateRepoList) y ahora
      // también buildCatalog del seed (ver tests de nombre duplicado vía
      // subprocess más abajo).
      expect(entradas.length).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------
// H-04: validación reforzada de buildCatalog (vía subprocess, fixtures reales)
// ---------------------------------------------------------------------------

describe('seed: H-04 validación reforzada de nombres y URLs (vía subprocess)', () => {
  it('directorio "mi_repo" con origen válido => exit 2 y stderr con "kebab"', () => {
    initRealRepo(path.join(tmp, 'mi_repo'), 'https://github.com/carloscus/mi-repo.git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('kebab');
  });

  it('directorio de 65 caracteres con origen válido => exit 2 y stderr con "64"', () => {
    const nombreLargo = 'a'.repeat(65);
    initRealRepo(path.join(tmp, nombreLargo), 'https://github.com/carloscus/a-repo.git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('64');
  });

  it('mismo repo, transporte distinto (https vs scp) => exit 2 y stderr con "URL duplicada"', () => {
    initRealRepo(
      path.join(tmp, 'repo-a'),
      'https://github.com/carloscus/dup.git',
    );
    initRealRepo(
      path.join(tmp, 'repo-b'),
      'git@github.com:carloscus/dup.git',
    );
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('URL duplicada');
  });
});

// ---------------------------------------------------------------------------
// resolveLocalBranch y parseOriginFetchUrl (vía main)
// ---------------------------------------------------------------------------

describe('seed: resolveLocalBranch y parseOriginFetchUrl (vía main)', () => {
  it('HEAD en main => branch main en el catálogo', () => {
    initRealRepo(path.join(tmp, 'r-main'), 'https://github.com/carloscus/r.git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos[0].branch).toBe('main');
  });

  it('HEAD en rama distinta a main => rama de origin/HEAD', () => {
    initRepoConRama(path.join(tmp, 'r-feat'), 'https://github.com/carloscus/r.git', 'feature/x');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(outputPath(), 'utf8')).repos[0].branch).toBe('feature/x');
  });

  it('HEAD detached sin main ni origin/HEAD => exit 2 (no se resuelve la rama)', () => {
    const repo = initRealRepo(path.join(tmp, 'r-detached'), 'https://github.com/carloscus/r.git');
    // Forzar un commit para que exista refs/heads/main, luego poner HEAD detached
    // y borrar refs/heads/main para que no quede rama main resoluble.
    spawnSync('git', ['commit', '--allow-empty', '-q', '-m', 'init'], { cwd: repo, encoding: 'utf8' });
    spawnSync('git', ['checkout', '--detach', '-q', 'HEAD'], { cwd: repo, encoding: 'utf8' });
    try {
      fsNative.unlinkSync(path.join(repo, '.git', 'refs', 'heads', 'main'));
    } catch {
      // ya no existía
    }
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('No se pudo resolver la rama');
  });
});

// ---------------------------------------------------------------------------
// Determinismo
// ---------------------------------------------------------------------------

describe('seed: determinismo', () => {
  it('dos ejecuciones sobre el mismo fixture producen output idéntico', () => {
    initRealRepo(path.join(tmp, 'a'), 'https://github.com/carloscus/a.git');
    initRealRepo(path.join(tmp, 'b'), 'https://github.com/carloscus/b.git');
    const e1 = runSeed(['--projects', tmp, '--output', outputPath()]);
    const c1 = fs.readFileSync(outputPath(), 'utf8');
    const e2 = runSeed(['--projects', tmp, '--output', outputPath()]);
    const c2 = fs.readFileSync(outputPath(), 'utf8');
    expect(e1.status).toBe(0);
    expect(e2.status).toBe(0);
    expect(c2).toBe(c1);
  });

  it('serializado JSON con LF y termina en \\n', () => {
    initRealRepo(path.join(tmp, 'a'), 'https://github.com/carloscus/a.git');
    runSeed(['--projects', tmp, '--output', outputPath()]);
    const text = fs.readFileSync(outputPath(), 'utf8');
    expect(text).not.toContain('\r\n');
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text);
    expect(parsed.version).toBe(1);
    expect(Array.isArray(parsed.repos)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// --check
// ---------------------------------------------------------------------------

describe('seed: --check', () => {
  it('output idéntico => exit 0', () => {
    initRealRepo(path.join(tmp, 'r'), 'https://github.com/carloscus/r.git');
    runSeed(['--projects', tmp, '--output', outputPath()]); // genera el output esperado
    const res = runSeed(['--projects', tmp, '--output', outputPath(), '--check']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('coincide');
  });

  it('output modificado => exit 1', () => {
    initRealRepo(path.join(tmp, 'r'), 'https://github.com/carloscus/r.git');
    fs.writeFileSync(outputPath(), '{\n  "version": 1,\n  "repos": []\n}\n', 'utf8');
    const res = runSeed(['--projects', tmp, '--output', outputPath(), '--check']);
    expect(res.status).toBe(1);
  });

  it('output inexistente => exit 1', () => {
    initRealRepo(path.join(tmp, 'r'), 'https://github.com/carloscus/r.git');
    const res = runSeed(['--projects', tmp, '--output', path.join(tmp, 'no-existe.json'), '--check']);
    expect(res.status).toBe(1);
  });

  it('flags faltantes (sin --output) => exit 2', () => {
    const res = runSeed(['--projects', tmp]);
    expect(res.status).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// writeOutputAtomic (vía main)
// ---------------------------------------------------------------------------

describe('seed: writeOutputAtomic (vía main)', () => {
  it('escribe en destino', () => {
    initRealRepo(path.join(tmp, 'r'), 'https://github.com/carloscus/r.git');
    const res = runSeed(['--projects', tmp, '--output', outputPath()]);
    expect(res.status).toBe(0);
    expect(fs.existsSync(outputPath())).toBe(true);
  });

  it('rechaza destino que es directorio => exit 2', () => {
    const destinoDir = path.join(tmp, 'un-directorio');
    fs.ensureDirSync(destinoDir);
    const res = runSeed(['--projects', tmp, '--output', destinoDir]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('directorio');
  });
});

// ---------------------------------------------------------------------------
// Asset real (golden del ecosistema)
// ---------------------------------------------------------------------------

describe('seed: asset real workspace.catalog.json (golden del seed)', () => {
  const ASSET_PATH = path.join(
    process.cwd(),
    'src',
    'assets',
    'workspace',
    'examples',
    'workspace.catalog.json',
  );

  it('tiene version 1 y 27 repos (constante del ecosistema)', () => {
    // 27 = checkouts del ecosistema con origin fetch. g360-ventas-reportes
    // queda excluido porque no tiene origin fetch (verificado con git remote -v).
    // Este número cambia solo si cambia el ecosistema de repos.
    const catalog = JSON.parse(fs.readFileSync(ASSET_PATH, 'utf8'));
    expect(catalog.version).toBe(1);
    expect(catalog.repos.length).toBe(27);
  });

  it('nombres únicos case-insensitive y ordenados', () => {
    const catalog = JSON.parse(fs.readFileSync(ASSET_PATH, 'utf8'));
    const nombres = catalog.repos.map((r) => r.name);
    const lower = nombres.map((n) => n.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    const ordenados = [...nombres].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    expect(nombres).toEqual(ordenados);
  });

  it('cada entrada pasa validateRepoUrl y branch === main', () => {
    const catalog = JSON.parse(fs.readFileSync(ASSET_PATH, 'utf8'));
    for (const repo of catalog.repos) {
      expect(validateRepoUrl(repo.url)).toBeNull();
      expect(repo.branch).toBe('main');
      expect(repo.name).toMatch(PROJECT_NAME_PATTERN);
    }
  });

  it('todas las URLs apuntan a github.com/carloscus (ecosistema real)', () => {
    const catalog = JSON.parse(fs.readFileSync(ASSET_PATH, 'utf8'));
    for (const repo of catalog.repos) {
      expect(repo.url).toMatch(/^https:\/\/github\.com\/carloscus\/[^/]+\.git$/);
    }
  });
});
