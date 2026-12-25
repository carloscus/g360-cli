/**
 * @file src/commands/task-remote.test.js
 * @description Tests de `g360 task finish --remote` (Q-028c-2b): plan remoto sin
 * gh ni escrituras, y aplicación remota (publicar rama + PR hacia main +
 * verify-remote + COLA `hecha` + metadata `hecha`). SIN cleanup (F-03).
 *
 * Todo se ejecuta sobre directorios temporales reales con `fs.mkdtemp` +
 * `fs.remove` (sin `vi.mock('fs')` ni `vi.mock('fs-extra')`). Git real offline
 * (repo local que actúa de `origin`; sin red). `gh` fake con registro de
 * llamadas. `auditFile` temporal con path absoluto. Sin `it.skip`.
 *
 * Clusters:
 *  A - CLI/JSON (finishAction con --json, --remote --local, --merge, dry-run domina --yes)
 *  B - plan/seguridad (planRemoteFinish, base main, rama inválida, slug)
 *  C - transacción local->remota (apply happy path, verify local falla)
 *  D - publicación/PR (publish falla, ensurePr falla, rama divergente, exit 2)
 *  E - audit/recuperación (idempotencia, noop, COLA inválida, metadata hecha)
 *  F - sin cleanup/regresión (worktree/metadata intactos, sin cleanup anunciado)
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { spawnSync } from 'child_process';
import {
  TaskError,
  defaultGitRunner,
} from '../lib/task.js';
import { finishTask } from '../lib/task-finish.js';
import {
  preflightRemoteContext,
  planRemoteFinish,
  applyRemoteFinish,
  validateSlugAndBranch,
  DEFAULT_AUDIT_FILE,
  planProjection,
} from '../lib/task-remote.js';
import { finishAction } from '../commands/task.js';

// ---------------------------------------------------------------------------
// Helpers de fixture
// ---------------------------------------------------------------------------

function gitSync(args, cwd) {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: 'echo',
    },
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} falló (${res.status}) en "${cwd}": ${res.stderr || res.stdout}`
    );
  }
  return (res.stdout || '').trim();
}

function initGitRepo(dir) {
  fs.ensureDirSync(dir);
  gitSync(['init', '-q'], dir);
  gitSync(['config', 'user.email', 'test@example.com'], dir);
  gitSync(['config', 'user.name', 'G360 Test'], dir);
  gitSync(['config', 'commit.gpgsign', 'false'], dir);
}

const COLA_EN_CURSO = [
  '# COLA.md - cola de tareas del ecosistema G360',
  '',
  '| ID | Repo | Area | Tarea | Archivos previstos | Depende de | Precondicion | Criterio de hecho | Estado |',
  '|----|------|------|-------|--------------------|------------|--------------|-------------------|--------|',
  '| Q-028c-1 | g360-cli | workspace/task | tarea de prueba | src | - | - | verificar | en curso |',
  '',
].join('\n');
// COLA con la tarea ya en 'en revision' (estado que deja finishTask local y que
// applyRemoteFinish espera como precondición).
const COLA_EN_REVISION = COLA_EN_CURSO.replace('en curso', 'en revision');
// COLA con la tarea ya en 'hecha' (estado inválido para republicar).
const COLA_HECHA = COLA_EN_CURSO.replace('en curso', 'hecha');

// Estado compartido por los tests del describe.
let tmp;
let root;
let projectsDir;
let colaPath;
let repoDir;
let originDir;
let originMainSha;
let worktreeDir;
let metadataPath;
let branchSha;
let baseSha;

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-remote-'));
  root = tmp;
  projectsDir = path.join(root, 'projects');
  const trees = path.join(projectsDir, '.trees');
  fs.ensureDirSync(trees);
  fs.writeJsonSync(path.join(root, 'workspace.json'), {
    version: 1,
    name: 'test-workspace',
    remote: '',
  });
  fs.writeFileSync(path.join(trees, '.gitignore'), '*\n', 'utf8');
  colaPath = path.join(projectsDir, 'COLA.md');
  fs.writeFileSync(colaPath, COLA_EN_CURSO, 'utf8');

  // --- origin (repo remoto local, sin red) ---
  originDir = path.join(root, 'origin.git');
  initGitRepo(originDir);
  gitSync(['checkout', '-b', 'main'], originDir);
  fs.writeFileSync(path.join(originDir, 'README.md'), '# origin\n', 'utf8');
  gitSync(['add', 'README.md'], originDir);
  gitSync(['commit', '-q', '-m', 'init'], originDir);
  originMainSha = gitSync(['rev-parse', 'main'], originDir);

  // --- repo de trabajo con remote origin ---
  repoDir = path.join(projectsDir, 'g360-cli');
  initGitRepo(repoDir);
  // Remote origin apuntando al path local para poder hacer fetch.
  gitSync(['remote', 'add', 'origin', originDir], repoDir);
  gitSync(['fetch', 'origin'], repoDir);
  // HEAD de repoDir = origin/main, para que la rama de la tarea tenga a origin/main como ancestro.
  gitSync(['checkout', '-b', 'main', 'refs/remotes/origin/main'], repoDir);
  // Luego se cambia el URL a uno tipo github (solo para parsear el slug; sin red).
  gitSync(['remote', 'set-url', 'origin', 'https://github.com/carloscus/g360-cli.git'], repoDir);

  // --- startTask: worktree + rama + metadatos + COLA en curso ---
  const startRes = await startTaskRemote({
    workspaceDir: root,
    repo: 'g360-cli',
    taskId: 'Q-028c-1',
  });
  worktreeDir = startRes.worktreeDir;
  metadataPath = startRes.metadataPath;

  // Un cambio en el worktree, commiteado en la rama de la tarea.
  fs.writeFileSync(path.join(worktreeDir, 'hola.txt'), 'hola\n', 'utf8');
  gitSync(['add', 'hola.txt'], worktreeDir);
  gitSync(['commit', '-q', '-m', 'chore(task): finish q-028c-1'], worktreeDir);

  // finishTask local para dejar COLA en `en revision` (precondición de applyRemoteFinish).
  const finishRes = await finishTask({
    workspaceDir: root,
    taskId: 'Q-028c-1',
    dryRun: false,
    yes: true,
    verifyCmd: 'node -e "process.exit(0)"',
    runGit: defaultGitRunner,
  });
  if (finishRes.status === 'error') {
    throw new Error(`finishTask setup falló: ${finishRes.plan.error}`);
  }

  branchSha = gitSync(['rev-parse', 'refs/heads/feat/q-028c-1-task'], repoDir);
  baseSha = gitSync(['rev-parse', 'refs/remotes/origin/main'], repoDir);
}, 60000);

afterEach(async () => {
  // Limpiar worktree registrado para evitar EBUSY al rmdir en Windows.
  try {
    if (repoDir && worktreeDir) {
      spawnSync(
        'git',
        ['worktree', 'remove', '--force', worktreeDir],
        { cwd: repoDir, encoding: 'utf8', windowsHide: true, stdio: 'ignore' }
      );
    }
  } catch {
    // ignorar
  }
  // fs.remove con reintentos por bloqueos de archivo transitorios (Windows EBUSY).
  let lastErr;
  for (let i = 0; i < 10; i++) {
    try {
      await fs.remove(tmp);
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}, 60000);

function startTaskRemote(params) {
  return import('../lib/task.js').then((m) => m.startTask(params));
}

// ---------------------------------------------------------------------------
// gh fake con registro de llamadas
// ---------------------------------------------------------------------------

function makeGh({
  slug = 'carloscus/g360-cli',
  failAt = null,
  failMessage = 'gh falló',
  worktreeDirParam, // si se pasa, ensurePr escribe un archivo sin trackear en el worktree
  verifyMismatch = false, // si true, verify-remote devuelve SHA distinto al head (tests 11/13)
  publishedRefs = {}, // rama -> sha ya publicado (idempotencia / re-run)
  pullRequests = [], // PRs existentes (idempotencia / re-run)
} = {}) {
  const calls = [];
  const published = { ...publishedRefs }; // rama -> sha publicado (se actualiza en POST git/refs)
  const prs = [...pullRequests]; // PRs existentes (lectura para ensurePr)
  const gh = async (endpoint, method = 'GET', body = null) => {
    calls.push({ endpoint, method, body });
    if (failAt && failAt(endpoint, method)) {
      const err = new Error(failMessage);
      err.exitCode = 500;
      err.stderr = failMessage;
      throw err;
    }
    const key = `${method} ${endpoint}`;
    // gh user (preflight de sesión)
    if (key === 'GET user') return { login: 'testuser' };

    // Handler unificado para GET repos/<slug>/git/ref/heads/<x>.
    const mRef = endpoint.match(/^repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/);
    if (method === 'GET' && mRef) {
      const refName = mRef[1];
      if (verifyMismatch && refName !== 'main') {
        return { object: { sha: '0'.repeat(40) } };
      }
      if (published[refName]) {
        return { object: { sha: published[refName] } };
      }
      if (refName === 'main') {
        const ref = `refs/remotes/origin/${refName}`;
        const res = spawnSync(
          'git',
          ['rev-parse', '--verify', '--quiet', ref],
          { cwd: repoDir, encoding: 'utf8' }
        );
        if (res.status === 0) return { object: { sha: res.stdout.trim() } };
        throw new Error(`no existe refs/heads/${refName} en remoto`);
      }
      // Rama de tarea: primero refs/heads/<x> (repo principal), luego remoto.
      const refHead = `refs/heads/${refName}`;
      let res = spawnSync(
        'git',
        ['rev-parse', '--verify', '--quiet', refHead],
        { cwd: repoDir, encoding: 'utf8' }
      );
      if (res.status === 0) return { object: { sha: res.stdout.trim() } };
      const refRemoto = `refs/remotes/origin/${refName}`;
      res = spawnSync(
        'git',
        ['rev-parse', '--verify', '--quiet', refRemoto],
        { cwd: repoDir, encoding: 'utf8' }
      );
      if (res.status === 0) return { object: { sha: res.stdout.trim() } };
      throw new Error(`no existe refs/heads/${refName} en remoto`);
    }

    // GET matching-refs/heads/<branch>: consulta el ESTADO REMOTO (publicado).
    const mMatch = endpoint.match(
      /^repos\/[^/]+\/[^/]+\/git\/matching-refs\/heads\/(.+)$/
    );
    if (method === 'GET' && mMatch) {
      const branch = mMatch[1];
      if (published[branch]) {
        return [{ ref: `refs/heads/${branch}`, object: { sha: published[branch] } }];
      }
      return [];
    }
    // POST blobs (publish): devolver SHA real del blob
    if (key === `POST repos/${slug}/git/blobs` && method === 'POST') {
      const buf = Buffer.from(String(body.content), 'base64');
      const res = spawnSync('git', ['hash-object', '-w', '--stdin'], {
        cwd: repoDir,
        input: buf,
        encoding: 'utf8',
      });
      if (res.status !== 0) throw new Error('hash-object falló: ' + res.stderr);
      return { sha: res.stdout.trim() };
    }
    // POST trees (publish): devolver el tree SHA real del commit head.
    if (key === `POST repos/${slug}/git/trees` && method === 'POST') {
      return { sha: gitSync(['rev-parse', 'refs/heads/feat/q-028c-1-task^{tree}'], repoDir) };
    }
    // POST commits (publish): devolver el commit SHA real del head.
    if (key === `POST repos/${slug}/git/commits` && method === 'POST') {
      return { sha: branchSha };
    }
    // POST git/refs (crear ref de la rama publicada): registrar para verify-remote.
    if (key === `POST repos/${slug}/git/refs` && method === 'POST') {
      const rama = body.ref.replace(/^refs\/heads\//, '');
      published[rama] = body.sha;
      return { ref: body.ref, object: { sha: body.sha } };
    }
    // GET pulls (listar PRs existentes)
    if (method === 'GET' && endpoint.includes('/pulls')) {
      return prs;
    }
    // POST pulls (crear PR vía /git/pulls)
    if (key === `POST repos/${slug}/git/pulls` && method === 'POST') {
      return { number: 42, html_url: `https://github.com/${slug}/pull/42` };
    }
    // POST pulls (ensurePr usa endpoint /pulls, no /git/pulls; puede llevar query string)
    if (method === 'POST' && endpoint.includes('/pulls') && !endpoint.includes('/git/')) {
      if (worktreeDirParam) {
        try {
          fs.writeFileSync(path.join(worktreeDirParam, 'sucio.txt'), 'sucio\n', 'utf8');
        } catch {
          // ignorar
        }
      }
      return { number: 42, html_url: `https://github.com/${slug}/pull/42` };
    }
    throw new Error(`no fixture para ${key}`);
  };
  return { gh, calls };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('task finish --remote (Q-028c-2b): planRemoteFinish', () => {
  // -------------------------------------------------------------------------
  // Cluster B: plan y seguridad
  // -------------------------------------------------------------------------

  it('1. plan sin --yes: 0 llamadas gh, 0 escrituras, exit 0, plan estable (F-07)', async () => {
    const { gh, calls } = makeGh();
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      runGit: defaultGitRunner,
      verifyCmd: 'node -e "process.exit(0)"',
    });
    expect(res.status).toBe('plan');
    expect(res.exitCode).toBe(0);
    expect(res.plan.empty).toBe(false);
    expect(res.plan.commitCount).toBeGreaterThan(0);
    expect(res.plan.base).toBe('main');
    expect(res.plan.slug).toBe('carloscus/g360-cli');
    // 0 llamadas gh: gh ni se invoca.
    expect(calls).toEqual([]);
    // Plan estable (F-07): sin entries/cwd/repoDir/worktreeDir/ff*.
    expect(res.plan).not.toHaveProperty('entries');
    expect(res.plan).not.toHaveProperty('cwd');
    expect(res.plan).not.toHaveProperty('repoDir');
    expect(res.plan).not.toHaveProperty('worktreeDir');
    expect(res.plan).not.toHaveProperty('ff');
    expect(res.plan).not.toHaveProperty('ffMain');
    expect(res.plan).not.toHaveProperty('allowMain');
    // verify indica cmd y executed.
    expect(res.plan.verify).toEqual({ cmd: 'node -e "process.exit(0)"', executed: false });
    // nulls explícitos no aplican en plan (solo en resultado de apply).
  });

  it('2. --remote --dry-run --yes domina dry-run → 0 gh, 0 escrituras (F-09a)', async () => {
    const { gh, calls } = makeGh();
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('plan');
    expect(res.exitCode).toBe(0);
    expect(calls).toEqual([]);
  });

  it('3. --merge / --ff-main / --allow-main → exit 2 "requiere fila propia", 0 gh', async () => {
    const { finishAction } = await import('../commands/task.js');
    const code = await finishAction('Q-028c-1', {
      dir: root,
      remote: true,
      yes: true,
      merge: 'merge',
    });
    expect(code).toBe(2);
  });

  it('4. --remote --local → exit 2', async () => {
    const { finishAction } = await import('../commands/task.js');
    const code = await finishAction('Q-028c-1', {
      dir: root,
      remote: true,
      local: true,
    });
    expect(code).toBe(2);
  });

  it('K2. finishAction ffMain:true + allowMain:true -> exit 2 "requiere fila propia", 0 gh', async () => {
    const calls = [];
    const gh = async () => {
      calls.push('x');
      throw new Error('gh no debería llamarse en rechazo temprano');
    };
    const code = await finishAction('Q-028c-1', {
      dir: root,
      remote: true,
      yes: true,
      ffMain: true,
      allowMain: true,
      gh,
    });
    expect(code).toBe(2);
    expect(calls).toEqual([]);
  });

  it('5. rama MAIN/Main (case-insensitive) rechazada antes de gh y de commit', async () => {
    for (const bad of ['main', 'MAIN', 'Main', 'master', 'MASTER']) {
      expect(() => validateSlugAndBranch('carloscus/g360-cli', bad)).toThrow(
        /publicar la rama/i
      );
    }
    expect(() => validateSlugAndBranch('carloscus/g360-cli', 'feat/q-028c-1-task')).not.toThrow();
    expect(() => validateSlugAndBranch('carloscus/g360-cli', 'feat/a#b')).toThrow(
      /caracteres no permitidos/i
    );
  });

  it('17. plan reporta empty=false cuando hay commits entre base y HEAD del worktree', async () => {
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('plan');
    expect(res.exitCode).toBe(0);
    expect(res.plan.empty).toBe(false);
    expect(res.plan.commitCount).toBeGreaterThanOrEqual(1);
    expect(res.plan.head).not.toBe(res.plan.baseSha);
  });

  it('18. base resuelta es main (seguridad M-2: no se abre PR contra otra base)', async () => {
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('plan');
    expect(res.plan.base).toBe('main');
  });

  it('B-F01. base no es main (develop) -> exit 2, 0 gh, 0 escrituras', async () => {
    // Crear un repo auxiliar cuyo origin/HEAD apunte a develop.
    const devOrigin = path.join(root, 'origin-dev.git');
    initGitRepo(devOrigin);
    gitSync(['checkout', '-b', 'develop'], devOrigin);
    fs.writeFileSync(path.join(devOrigin, 'README.md'), '# dev\n', 'utf8');
    gitSync(['add', 'README.md'], devOrigin);
    gitSync(['commit', '-q', '-m', 'init dev'], devOrigin);
    gitSync(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop'], devOrigin);

    const devRepo = path.join(projectsDir, 'g360-dev');
    initGitRepo(devRepo);
    gitSync(['remote', 'add', 'origin', devOrigin], devRepo);
    gitSync(['fetch', 'origin'], devRepo);
    gitSync(['checkout', '-b', 'main', 'refs/remotes/origin/develop'], devRepo);
    gitSync(['remote', 'set-url', 'origin', 'https://github.com/carloscus/g360-dev.git'], devRepo);
    // Rama de tarea sobre develop (base no main) sin mover HEAD de devRepo.
    gitSync(['branch', 'feat/q-028c-1-dev-task', 'refs/remotes/origin/develop'], devRepo);
    const devWorktree = path.join(root, 'projects', '.trees', 'g360-dev', 'feat', 'q-028c-1-dev-task');
    gitSync(['worktree', 'add', devWorktree, 'feat/q-028c-1-dev-task'], devRepo);
    fs.writeFileSync(path.join(devWorktree, 'x.txt'), 'x\n', 'utf8');
    gitSync(['add', 'x.txt'], devWorktree);
    gitSync(['commit', '-q', '-m', 'chore(dev)'], devWorktree);

    const devBranchSha = gitSync(['rev-parse', 'HEAD'], devWorktree);

    const { gh, calls } = makeGh();
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-dev',
      repoDir: devRepo,
      worktreeDir: devWorktree,
      branch: 'feat/q-028c-1-dev-task',
      base: 'main',
      slug: 'carloscus/g360-dev',
      owner: 'carloscus',
      runGit: defaultGitRunner,
      verifyCmd: `node -e "console.log(${devBranchSha})"`,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/no es "main"/i);
    expect(calls).toEqual([]);
  });
}, 60000);

describe('task finish --remote (Q-028c-2b): applyRemoteFinish', () => {
  // -------------------------------------------------------------------------
  // Cluster C: transacción local -> remota
  // -------------------------------------------------------------------------

  it('6. happy path --remote --yes: orden gh (user → reconcile → publish → verify → PR), COLA hecha, metadata hecha, sin cleanup', async () => {
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      reason: 'publicación aprobada',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    expect(res.verify).toBe('ok');
    expect(res.pr).toMatchObject({ number: 42 });
    expect(res.audit.outcome).toBe('published');
    // COLA pasó a hecha (F-05: outcome canónico)
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| hecha \|/);
    // Metadata pasó a hecha (F-06)
    const meta = fs.readJsonSync(metadataPath);
    expect(meta.state).toBe('hecha');
    // Orden de llamadas: user primero
    const userIdx = calls.findIndex((c) => c.endpoint === 'user');
    expect(userIdx).toBe(0);
    // Sin PATCH ni DELETE
    for (const c of calls) {
      expect(c.method).not.toBe('PATCH');
      expect(c.method).not.toBe('DELETE');
    }
    // F-03: no hay cleanup => worktree y metadata intactos.
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metadataPath)).toBe(true);
  });

  it('7. verify local falla con --remote --yes → 0 publicaciones, COLA en revision', async () => {
    const { finishAction } = await import('../commands/task.js');
    // gh fake que solo responde user (preflight) y deja que verify falle en finishTask.
    const ghFake = async (endpoint) => {
      if (endpoint === 'user') return { login: 'testuser' };
      throw new Error('gh no debería llamarse para verify');
    };
    const code = await finishAction('Q-028c-1', {
      dir: root,
      remote: true,
      yes: true,
      verify: 'node -e "process.exit(1)"',
      gh: ghFake,
    });
    expect(code).toBe(2);
    // COLA queda como estaba tras finishTask del beforeEach: 'en revision'.
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
  });

  it('8. publish falla (gh falla en POST refs): COLA en revision, metadata/worktree intactos, audit failed step publish, token redactado', async () => {
    const { gh, calls } = makeGh({
      failAt: (endpoint, method) =>
        endpoint === 'repos/carloscus/g360-cli/git/refs' && method === 'POST',
      failMessage: 'gh falló con token secreto ghp_1234567890abcdef',
    });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      reason: 'token secreto ghp_1234567890abcdef',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.audit.step).toBe('publish');
    expect(res.audit.error).not.toContain('ghp_1234567890abcdef');
    expect(res.audit.error).toContain('***REDACTED***');
    // COLA sigue en revisión (no pasó a hecha)
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
    // metadata y worktree intactos
    expect(fs.existsSync(metadataPath)).toBe(true);
    expect(fs.existsSync(worktreeDir)).toBe(true);
  });

  it('9. ensurePr falla tras publicar: COLA en revision, sin cleanup, audit failed step pr, mensaje dice rama publicada', async () => {
    const { gh, calls } = makeGh({
      failAt: (endpoint, method) =>
        method === 'POST' && endpoint.includes('/pulls') && !endpoint.includes('/git/'),
    });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.audit.step).toBe('pr');
    expect(String(res.error)).toMatch(/QUED[ÓO] PUBLICADA/);
    // COLA sigue en revisión
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
    // sin cleanup: worktree y metadata intactos
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metadataPath)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Cluster D: publicación / PR / seguridad (exit 2)
  // -------------------------------------------------------------------------

  it('11. verify remoto mismatch → error, COLA en revision, sin cleanup', async () => {
    const { gh, calls } = makeGh({ verifyMismatch: true });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.audit.step).toBe('verify-remote');
    expect(res.audit.verify).toBe('failed');
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metadataPath)).toBe(true);
  });

  it('12. gh sin sesión (gh("user") falla) → error claro, 0 escrituras', async () => {
    const calls = [];
    const gh = async () => {
      calls.push('user');
      const err = new Error('no hay sesión de gh');
      err.exitCode = 1;
      throw err;
    };
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/sesión de gh|gh auth login/i);
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/); // quedó del beforeEach
    expect(fs.existsSync(metadataPath)).toBe(true);
    expect(fs.existsSync(worktreeDir)).toBe(true);
  });

  it('13. verify falla => no se anuncia ni ejecuta cleanup', async () => {
    let worktreeRemoveCalled = false;
    const { gh, calls } = makeGh({ verifyMismatch: true });
    const runGit = async (args, opts) => {
      if (args.includes('worktree') && args.includes('remove')) {
        worktreeRemoveCalled = true;
      }
      return defaultGitRunner(args, opts);
    };
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit,
    });
    expect(res.status).toBe('error');
    expect(worktreeRemoveCalled).toBe(false);
    expect(fs.existsSync(worktreeDir)).toBe(true);
  });

  it('D-F04. árbol sucio -> exit 2 (buildPlan PreconditionError)', async () => {
    // Ensucio el worktree: buildPlan exige árbol limpio.
    fs.writeFileSync(path.join(worktreeDir, 'sucio.txt'), 'sucio\n', 'utf8');
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    // 0 llamadas de publicación (no llegó a publish).
    const postRefs = calls.filter((c) => c.method === 'POST' && c.endpoint.endsWith('/git/refs'));
    expect(postRefs).toEqual([]);
    // COLA intacta (en revision)
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
  });

  it('D-F04c. rama remota divergente -> exit 2, COLA en revision, 0 POST pulls (F-09c)', async () => {
    // La rama ya existe remota con SHA distinto al head local => publish rechaza antes de escribir.
    const shaDivergente = '1'.repeat(40);
    const { gh, calls } = makeGh({
      publishedRefs: { ['feat/q-028c-1-task']: shaDivergente },
    });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    // COLA queda en revision (no pasó a hecha)
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
    // 0 POST pulls (no se llegó a crear PR)
    const postPulls = calls.filter((c) => c.method === 'POST' && c.endpoint.includes('/pulls') && !c.endpoint.includes('/git/'));
    expect(postPulls).toEqual([]);
    // 0 POST git/refs (no se creó ref porque ya existe y diverge)
    const postRefs = calls.filter((c) => c.method === 'POST' && c.endpoint.endsWith('/git/refs'));
    expect(postRefs).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Cluster E: audit / recuperación / idempotencia
  // -------------------------------------------------------------------------

  it('10. re-run idempotente: ref ya == HEAD + PR existente → already-published, sin duplicar, COLA hecha, metadata hecha, sin cleanup', async () => {
    const prExistente = [
      {
        number: 42,
        head: { ref: 'feat/q-028c-1-task' },
        base: { ref: 'main' },
        html_url: `https://github.com/carloscus/g360-cli/pull/42`,
      },
    ];
    const opts = {
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      runGit: defaultGitRunner,
    };
    const { gh, calls } = makeGh({
      publishedRefs: { ['feat/q-028c-1-task']: branchSha },
      pullRequests: prExistente,
    });
    const res = await applyRemoteFinish({ ...opts, auditFile: path.join(root, 'audit.jsonl'), gh });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    expect(res.audit.outcome).toBe('already-published'); // F-05
    expect(res.pr).toMatchObject({ existing: true, number: 42 });
    // COLA pasó a hecha.
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| hecha \|/);
    // Metadata pasó a hecha (F-06).
    const meta = fs.readJsonSync(metadataPath);
    expect(meta.state).toBe('hecha');
    // Audit: ok para already-published (F-05).
    expect(res.audit.outcome).toBe('already-published');
    // Sin duplicar: no hay POST git/refs (ref ya == HEAD) ni POST pulls nuevo (PR existente vía GET).
    const postRefs = calls.filter((c) => c.method === 'POST' && c.endpoint.endsWith('/git/refs'));
    const postPulls = calls.filter((c) => c.method === 'POST' && c.endpoint.includes('/pulls') && !c.endpoint.includes('/git/'));
    expect(postRefs).toEqual([]);
    expect(postPulls).toEqual([]);
    // F-03: sin cleanup => worktree y metadata intactos con PR abierto.
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metadataPath)).toBe(true);
  });

  it('E-F10. noop: rango vacío => outcome noop, exit 0, COLA queda como está (no auto-hecha)', async () => {
    // Mover la rama de la tarea a origin/main para que no haya commits entre base y head.
    gitSync(['checkout', '-B', 'feat/q-028c-1-task', 'refs/remotes/origin/main'], worktreeDir);
    // Verificar que el worktree esté limpio (fin de la transacción anterior dejó todo limpio).
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('noop');
    expect(res.exitCode).toBe(0);
    expect(res.audit.outcome).toBe('noop'); // F-05/F-10
    expect(res.verify).toBe('not-run'); // W4b: contrato not-run|ok|failed|skipped
    // COLA queda como estaba (en revision), no auto-hecha (F-10).
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en revision \|/);
    // No se publicó: no hay POST git/refs ni POST pulls.
    const postRefs = calls.filter((c) => c.method === 'POST' && c.endpoint.endsWith('/git/refs'));
    const postPulls = calls.filter((c) => c.method === 'POST' && c.endpoint.includes('/pulls') && !c.endpoint.includes('/git/'));
    expect(postRefs).toEqual([]);
    expect(postPulls).toEqual([]);
  });

  it('E-F02. COLA inválida (hecha) -> exit 2, 0 llamadas API, COLA intacta', async () => {
    // Dejar COLA en 'hecha' (no se puede publicar dos veces).
    fs.writeFileSync(colaPath, COLA_HECHA, 'utf8');
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/en revision|hecha/i);
    // 0 llamadas API (no llegó a publicar).
    expect(calls).toEqual([]);
    // COLA intacta (hecha).
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| hecha \|/);
  });

  it('14. audit JSONL: 1 línea, campos, reason registrado, tokens redactados', async () => {
    const auditFile = path.join(root, 'audit.jsonl');
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      reason: 'token secreto ghp_abcdef1234567890',
      auditFile,
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('ok');
    const content = fs.readFileSync(auditFile, 'utf8').trim();
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    const entry = JSON.parse(lines[0]);
    expect(entry.operation).toBe('task-finish-remote');
    expect(entry.taskId).toBe('q-028c-1');
    expect(entry.repo).toBe('g360-cli');
    expect(entry.slug).toBe('carloscus/g360-cli');
    expect(entry.branch).toBe('feat/q-028c-1-task');
    expect(entry.base).toBe('main');
    expect(entry.reason).toContain('token secreto');
    expect(entry.reason).not.toContain('ghp_abcdef1234567890');
    expect(entry.reason).toContain('***REDACTED***');
    expect(entry.outcome).toBe('published');
    expect(entry.pr).toMatchObject({ number: 42 });
    expect(entry.verify).toBe('ok');
    expect(entry.ts).toBeTruthy();
    expect(entry.actor).toBe('testuser');
    // F-05: texto "Audit: ok" para published.
    expect(entry.outcome).toBe('published');
  });

  it('15. --json: stdout es JSON válido, stderr aparte (F-08)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Plan remoto exitoso (stdout JSON puro, stderr vacío).
      const code = await finishAction('Q-028c-1', {
        dir: root,
        remote: true,
        json: true,
      });
      expect(code).toBe(0);
      expect(logSpy).toHaveBeenCalled();
      const stdout = logSpy.mock.calls[0][0];
      const doc = JSON.parse(stdout);
      expect(doc.status).toBe('plan');
      expect(doc.exitCode).toBe(0);
      expect(doc.plan).toMatchObject({
        taskId: 'q-028c-1',
        repo: 'g360-cli',
        slug: 'carloscus/g360-cli',
        branch: 'feat/q-028c-1-task',
        base: 'main',
      });
      expect(doc.pr).toBeNull();
      expect(doc.verify).toBe('not-run');
      expect(doc.audit).toBeNull();
      expect(doc.error).toBeNull();
      // stderr no contiene el JSON (errores/avisos solo a stderr).
      const stderrCalls = errSpy.mock.calls.map((c) => c[0]).join('\n');
      expect(stderrCalls).not.toContain('"status"');
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('15b. --json en error: stdout JSON puro parseable, error a stderr (F-08)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // --remote --local es rechazo temprano (exit 2); con json imprime JSON en stdout.
      const code = await finishAction('Q-028c-1', {
        dir: root,
        remote: true,
        local: true,
        json: true,
      });
      expect(code).toBe(2);
      expect(logSpy).toHaveBeenCalled();
      const doc = JSON.parse(logSpy.mock.calls[0][0]);
      expect(doc.exitCode).toBe(2);
      expect(doc.error).toBeTruthy();
      expect(doc.status).toBe('error');
      // stderr puede tener el mensaje de error.
      const stderrCalls = errSpy.mock.calls.map((c) => c[0]).join('\n');
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('16. ghUser usa la gh inyectada (unitario)', async () => {
    const { ghUser } = await import('../lib/apipush/gh-shell.js');
    let inyectada = false;
    const ghFake = async (endpoint) => {
      inyectada = true;
      return { login: 'injetado' };
    };
    const user = await ghUser(ghFake);
    expect(inyectada).toBe(true);
    expect(user.login).toBe('injetado');
  });

  // -------------------------------------------------------------------------
  // Cluster F: sin cleanup / regresión
  // -------------------------------------------------------------------------

  it('19. PR abierto => worktree, rama y metadata intactos (no hay cleanup) (F-03)', async () => {
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    // Todo se conserva con PR abierto.
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metadataPath)).toBe(true);
    const branchShaRes = spawnSync(
      'git',
      ['rev-parse', '--verify', '--quiet', 'refs/heads/feat/q-028c-1-task'],
      { cwd: repoDir, encoding: 'utf8' }
    );
    expect(branchShaRes.status).toBe(0);
    // Nunca se anuncia cleanup ni hay campo cleanup en audit.
    expect(res.audit).not.toHaveProperty('cleanup');
  });

  it('20. COLA en estado inesperado al cerrar (\'en curso\') -> error accionable exit 2 (COLA intacta) (F-02)', async () => {
    // Dejar COLA en 'en curso' y llamar applyRemoteFinish.
    // planColaRevision (dentro de preflightRemoteContext) intenta pasar en curso -> en revision,
    // pero si la COLA ya fue manipulada a un estado distinto (hecha/duplicada/ausente), falla.
    fs.writeFileSync(colaPath, COLA_EN_CURSO, 'utf8');
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/en curso|en revision|cola/i);
    // COLA intacta (en curso, no se tocó).
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| en curso \|/);
    // 0 llamadas API (no se publicó).
    expect(calls).toEqual([]);
  });

  it('K3. verify falla con token en stderr: no filtra el token en salida (printFinishResult + TaskError de verify)', async () => {
    // verify imprime un token SOLO por stderr (el cmd está limpio) y falla.
    // printFinishResult (modo local, no --json) imprime plan.error/warnings sin
    // redactar: fuga del token. El TaskError de verify embebe stdout/stderr crudos.
    process.env.G360_TEST_TOKEN = 'ghp_1234567890abcdef';
    const verifyCmd = 'node -e "process.stderr.write(process.env.G360_TEST_TOKEN); process.exit(1)"';
    const l = vi.spyOn(console, 'log').mockImplementation(() => {});
    const e = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', {
        dir: root,
        remote: false,
        yes: true,
        verify: verifyCmd,
      });
      expect(code).toBe(2);
      const stdout = l.mock.calls.map((c) => c[0]).join('\n');
      const stderr = e.mock.calls.map((c) => c[0]).join('\n');
      expect(stdout).not.toContain('ghp_1234567890abcdef');
      expect(stderr).not.toContain('ghp_1234567890abcdef');
    } finally {
      delete process.env.G360_TEST_TOKEN;
      l.mockRestore();
      e.mockRestore();
    }
  });

  it('K1. origin/HEAD → develop: applyRemoteFinish exit 2, 0 gh/escrituras (guard M-2)', async () => {
    // Escenario independiente: origin con develop como rama por defecto
    // (origin/HEAD → develop). applyRemoteFinish debe rechazar en el guard de
    // base (task-remote.js:518-527) antes de cualquier llamada gh o escritura.
    const devOrigin = path.join(root, 'origin-k1.git');
    initGitRepo(devOrigin);
    gitSync(['checkout', '-b', 'develop'], devOrigin);
    fs.writeFileSync(path.join(devOrigin, 'README.md'), '# dev\n', 'utf8');
    gitSync(['add', 'README.md'], devOrigin);
    gitSync(['commit', '-q', '-m', 'init dev'], devOrigin);
    gitSync(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop'], devOrigin);

    const devRepo = path.join(projectsDir, 'g360-k1');
    initGitRepo(devRepo);
    gitSync(['remote', 'add', 'origin', devOrigin], devRepo);
    gitSync(['fetch', 'origin'], devRepo);
    gitSync(['checkout', '-b', 'main', 'refs/remotes/origin/develop'], devRepo);
    gitSync(['remote', 'set-url', 'origin', 'https://github.com/carloscus/g360-k1.git'], devRepo);
    gitSync(['branch', 'feat/q-028c-1-k1-task', 'refs/remotes/origin/develop'], devRepo);
    const devWorktree = path.join(projectsDir, '.trees', 'g360-k1', 'feat', 'q-028c-1-k1-task');
    gitSync(['worktree', 'add', devWorktree, 'feat/q-028c-1-k1-task'], devRepo);
    fs.writeFileSync(path.join(devWorktree, 'x.txt'), 'x\n', 'utf8');
    gitSync(['add', 'x.txt'], devWorktree);
    gitSync(['commit', '-q', '-m', 'chore(k1)'], devWorktree);

    // finishTask local para dejar COLA en `en revision` (precondición de applyRemoteFinish).
    await startTaskRemote({ workspaceDir: root, repo: 'g360-k1', taskId: 'Q-028c-1-k1' });
    await finishTask({
      workspaceDir: root,
      taskId: 'Q-028c-1-k1',
      dryRun: false,
      yes: true,
      verifyCmd: 'node -e "process.exit(0)"',
      runGit: defaultGitRunner,
    });
    const k1Metadata = path.join(devWorktree, '.tasks', 'q-028c-1-k1-task.json');

    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1-k1',
      repo: 'g360-k1',
      repoDir: devRepo,
      worktreeDir: devWorktree,
      branch: 'feat/q-028c-1-k1-task',
      base: 'main',
      metadataPath: k1Metadata,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit-k1.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/no es "main"/i);
    // 0 llamadas gh
    expect(calls).toEqual([]);
    // COLA intacta (en revision para la tarea k1)
    const c = fs.readFileSync(colaPath, 'utf8');
    expect(c).toMatch(/\| en revision \|/);
  });

  it('F-07. plan proyección estable (sin entries/cwd/repoDir/worktreeDir/ff*) y verify {cmd,executed}', async () => {
    const res = await planRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      runGit: defaultGitRunner,
      verifyCmd: 'node -e "process.exit(0)"',
    });
    const proj = planProjection(res.plan);
    expect(proj).toEqual({
      taskId: 'q-028c-1',
      repo: 'g360-cli',
      slug: 'carloscus/g360-cli',
      owner: 'carloscus',
      branch: 'feat/q-028c-1-task',
      base: 'main',
      head: res.plan.head,
      baseSha: res.plan.baseSha,
      commitCount: res.plan.commitCount,
      verify: { cmd: 'node -e "process.exit(0)"', executed: false },
      dirty: res.plan.dirty,
      empty: false,
      dryRun: false,
      pr: true,
    });
    expect(proj).not.toHaveProperty('entries');
    expect(proj).not.toHaveProperty('cwd');
    expect(proj).not.toHaveProperty('repoDir');
    expect(proj).not.toHaveProperty('worktreeDir');
    expect(proj).not.toHaveProperty('ff');
    expect(proj).not.toHaveProperty('ffMain');
    expect(proj).not.toHaveProperty('allowMain');
  });

  it('F-05. texto "Audit: ok" para published y already-published', async () => {
    // published: happy path con COLA en en revision (ver test 6).
    // already-published: COLA en en revision (fresh beforeEach), ref ya publicada + PR existente.
    const prExistente = [
      {
        number: 42,
        head: { ref: 'feat/q-028c-1-task' },
        base: { ref: 'main' },
        html_url: `https://github.com/carloscus/g360-cli/pull/42`,
      },
    ];
    const { gh, calls } = makeGh({
      publishedRefs: { ['feat/q-028c-1-task']: branchSha },
      pullRequests: prExistente,
    });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit-f05.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    expect(res.audit.outcome).toBe('already-published');
    // Sin duplicar llamadas de escritura (ref ya == HEAD, PR existente vía GET).
    const postRefs = calls.filter((c) => c.method === 'POST' && c.endpoint.endsWith('/git/refs'));
    const postPulls = calls.filter((c) => c.method === 'POST' && c.endpoint.includes('/pulls') && !c.endpoint.includes('/git/'));
    expect(postRefs).toEqual([]);
    expect(postPulls).toEqual([]);
    // COLA pasó a hecha (applyColaHecha sobre en revision).
    const cola = fs.readFileSync(colaPath, 'utf8');
    expect(cola).toMatch(/\| hecha \|/);
  });

  it('F-06. metadata.state = hecha al finalizar con éxito', async () => {
    const { gh, calls } = makeGh();
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile: path.join(root, 'audit3.jsonl'),
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('ok');
    const meta = fs.readJsonSync(metadataPath);
    expect(meta.state).toBe('hecha');
  });

  // ---------------------------------------------------------------------------
  // Cluster A: CLI / JSON (C4, W5) - finishAction con --json
  // ---------------------------------------------------------------------------

  it('C4b. --json: gh sin sesión emite UN doc JSON parseable en stdout (error a stderr)', async () => {
    const ghFake = async () => {
      const err = new Error('no hay sesión de gh');
      err.exitCode = 1;
      throw err;
    };
    const l = vi.spyOn(console, 'log').mockImplementation(() => {});
    const e = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', {
        dir: root,
        remote: true,
        yes: true,
        json: true,
        gh: ghFake,
      });
      expect(code).toBe(2);
      const doc = JSON.parse(l.mock.calls[0][0]);
      expect(doc.status).toBe('error');
      expect(doc.exitCode).toBe(2);
      expect(doc.error).toMatch(/sesión de gh|gh auth login/i);
      const stderr = e.mock.calls.map((c) => c[0]).join('\n');
      expect(stderr).not.toContain('"status"');
    } finally {
      l.mockRestore();
      e.mockRestore();
    }
  });

  it('C4c. --json: finishTask error (verify falla) emite UN doc JSON parseable en stdout', async () => {
    const ghFake = async (endpoint) => {
      if (endpoint === 'user') return { login: 'testuser' };
      throw new Error('gh no debería llamarse');
    };
    const l = vi.spyOn(console, 'log').mockImplementation(() => {});
    const e = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', {
        dir: root,
        remote: true,
        yes: true,
        json: true,
        verify: 'node -e "process.exit(1)"',
        gh: ghFake,
      });
      expect(code).toBe(2);
      const doc = JSON.parse(l.mock.calls[0][0]);
      expect(doc.status).toBe('error');
      expect(doc.exitCode).toBe(2);
      expect(doc.error).toBeTruthy();
      const stderr = e.mock.calls.map((c) => c[0]).join('\n');
      expect(stderr).not.toContain('"status"');
    } finally {
      l.mockRestore();
      e.mockRestore();
    }
  });

  it('W5. dry-run domina --yes (condición CLI real en finishAction): 0 gh, plan, exit 0', async () => {
    const { gh, calls } = makeGh();
    const code = await finishAction('Q-028c-1', {
      dir: root,
      remote: true,
      dryRun: true,
      yes: true,
      gh,
    });
    expect(code).toBe(0);
    expect(calls).toEqual([]);
  });

  it('W1. fallo de publicación => 1 sola línea JSONL en audit', async () => {
    const auditFile = path.join(root, 'audit-w1.jsonl');
    const { gh, calls } = makeGh({
      failAt: (endpoint, method) =>
        endpoint === 'repos/carloscus/g360-cli/git/refs' && method === 'POST',
    });
    const res = await applyRemoteFinish({
      taskId: 'Q-028c-1',
      repo: 'g360-cli',
      repoDir,
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      base: 'main',
      metadataPath,
      colaPath,
      verifyCmd: 'node -e "process.exit(0)"',
      auditFile,
      gh,
      runGit: defaultGitRunner,
    });
    expect(res.status).toBe('error');
    expect(res.exitCode).toBe(2);
    const content = fs.readFileSync(auditFile, 'utf8').trim();
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1); // W1: una sola línea por apply
    const entry = JSON.parse(lines[0]);
    expect(entry.step).toBe('publish');
    expect(entry.outcome).toBe('failed');
  });

  it('P6. fallo de applyColaHecha post-PR => audit.step === cola-hecha, outcome failed, pr poblado, COLA intacta', async () => {
    // COLA en `en revision` (del beforeEach). La ponemos de solo lectura para que
    // writeColaAtomic (dentro de applyColaHecha) falle con EPERM/EACCES post-PR.
    // revalidarColaEnRevision solo LEE, así que pasa; el fallo ocurre al escribir.
    const originalMode = fs.statSync(colaPath).mode;
    fs.chmodSync(colaPath, 0o444); // read-only
    try {
      const { gh, calls } = makeGh(); // happy path: publish + verify + PR OK
      const res = await applyRemoteFinish({
        taskId: 'Q-028c-1',
        repo: 'g360-cli',
        repoDir,
        worktreeDir,
        branch: 'feat/q-028c-1-task',
        base: 'main',
        metadataPath,
        colaPath,
        verifyCmd: 'node -e "process.exit(0)"',
        auditFile: path.join(root, 'audit-p6.jsonl'),
        gh,
        runGit: defaultGitRunner,
      });
      expect(res.status).toBe('error');
      expect(res.exitCode).toBe(2);
      // El step no queda stale en 'pr': se setea a 'cola-hecha' antes de applyColaHecha.
      expect(res.audit.step).toBe('cola-hecha');
      expect(res.audit.outcome).toBe('failed');
      // PR ya se publicó/creó antes de fallar la COLA.
      expect(res.audit.pr).toMatchObject({ number: 42 });
      // COLA intacta (sigue en en revision, no se escribió).
      const cola = fs.readFileSync(colaPath, 'utf8');
      expect(cola).toMatch(/\| en revision \|/);
    } finally {
      // Restaurar permisos para que afterEach pueda borrar tmp.
      fs.chmodSync(colaPath, originalMode);
    }
  });
}, 60000);
