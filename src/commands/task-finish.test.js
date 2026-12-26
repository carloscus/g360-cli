/**
 * @file src/commands/task-finish.test.js
 * @description Tests para `finishTask` (Q-028c-2a, chunk 1: local-only,
 * dry-run, verificación, commit, COLA `en revision`).
 *
 * Todo corre sobre directorios temporales reales con `fs.mkdtemp` (sin
 * `vi.mock('fs')` ni red). Git real offline en un repo temporal; la
 * verificación usa un `runShell` inyectado para no ejecutar la suite del repo
 * anfitrión.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';

import { startTask, parseColaRows, defaultGitRunner } from '../lib/task.js';
import {
  finishTask,
  extractVerifyCommand,
  planTaskCleanup,
  defaultShellRunner,
  TASK_STATE_IN_REVIEW,
} from '../lib/task-finish.js';
import { finishAction } from './task.js';

const FIXTURE = path.join(process.cwd(), 'tests', 'fixtures', 'cola-mini.md');
const FIXTURE_COLA = fs.readFileSync(FIXTURE, 'utf8');

const AGENTS_MD = [
  '# AGENTS.md',
  '',
  '## Verificación',
  '',
  '```bash',
  'npm test',
  '```',
  '',
].join('\n');

let tmp;
let workspace;
let colaPath;
let worktreeDir;
let metaPath;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function gitSync(args, cwd) {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} falló (${res.status}) en "${cwd}": ${res.stderr || res.stdout}`
    );
  }
  return res.stdout || '';
}

function initGitRepo(dir) {
  fs.ensureDirSync(dir);
  gitSync(['init', '-q'], dir);
  gitSync(['config', 'user.email', 'test@example.com'], dir);
  gitSync(['config', 'user.name', 'G360 Test'], dir);
  gitSync(['config', 'commit.gpgsign', 'false'], dir);
  fs.writeFileSync(path.join(dir, 'README.md'), '# fixture repo\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), AGENTS_MD, 'utf8');
  gitSync(['add', 'README.md', 'AGENTS.md'], dir);
  gitSync(['commit', '-q', '-m', 'init'], dir);
}

function makeWorkspace(root) {
  const projects = path.join(root, 'projects');
  const trees = path.join(projects, '.trees');
  fs.ensureDirSync(trees);
  fs.writeJsonSync(path.join(root, 'workspace.json'), {
    version: 1,
    name: 'test-workspace',
    remote: '',
  });
  fs.writeFileSync(path.join(trees, '.gitignore'), '*\n', 'utf8');
  fs.writeFileSync(path.join(projects, 'COLA.md'), FIXTURE_COLA, 'utf8');
  initGitRepo(path.join(projects, 'g360-cli'));
}

function fakeShell(calls, result = { code: 0, stdout: 'ok', stderr: '' }) {
  return async (cmd, opts) => {
    calls.push({ cmd, cwd: opts && opts.cwd });
    return result;
  };
}

async function startFixtureTask() {
  const started = await startTask({
    workspaceDir: tmp,
    repo: 'g360-cli',
    taskId: 'Q-028c-1',
    env: {},
  });
  expect(started.action).toBe('created');
  worktreeDir = started.worktreeDir;
  metaPath = started.metadataPath;
  // Cambio sin commitear para que exista algo que commitear.
  fs.writeFileSync(path.join(worktreeDir, 'cambio.txt'), 'cambio de prueba\n', 'utf8');
}

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-finish-test-'));
  workspace = tmp;
  makeWorkspace(tmp);
  colaPath = path.join(tmp, 'projects', 'COLA.md');
  await startFixtureTask();
});

afterEach(async () => {
  await fs.remove(tmp);
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('task finish (Q-028c-2a chunk 1)', () => {
  it('dry-run: ejecuta verificación, planifica commit/merge/push/limpieza y no modifica nada', async () => {
    const calls = [];
    const colaBefore = fs.readFileSync(colaPath, 'utf8');
    const headBefore = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
      env: {},
    });

    expect(res.exitCode).toBe(0);
    expect(res.status).toBe('dry-run');
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('npm test');
    expect(calls[0].cwd).toBe(worktreeDir);
    expect(res.plan.verify.ok).toBe(true);
    expect(res.plan.verify.cmd).toBe('npm test');
    expect(res.colaAction).toBe('update');
    expect(res.plan.commit.changed).toBe(true);
    expect(res.plan.commit.executed).toBe(false);
    expect(res.plan.cola.action).toBe('update');
    expect(res.plan.cola.to).toBe(TASK_STATE_IN_REVIEW);
    expect(res.plan.cola.executed).toBe(false);
    expect(res.plan.merge.executed).toBe(false);
    expect(res.plan.push.executed).toBe(false);
    expect(res.plan.cleanup.executed).toBe(false);
    expect(res.plan.cleanup.targets).toContain(metaPath);
    expect(res.plan.cleanup.targets).toContain(worktreeDir);

    const kinds = res.plan.cleanup.steps.map((s) => s.kind);
    expect(kinds).toEqual(['worktree', 'branch', 'metadata', 'cola']);
    const branchStep = res.plan.cleanup.steps.find((s) => s.kind === 'branch');
    expect(branchStep.command).toMatch(/git -C .* branch -d/);
    const metaStep = res.plan.cleanup.steps.find((s) => s.kind === 'metadata');
    expect(metaStep.when).toBe('hecha');
    expect(metaStep.executed).toBe(false);
    const colaStep = res.plan.cleanup.steps.find((s) => s.kind === 'cola');
    expect(colaStep.from).toBe(TASK_STATE_IN_REVIEW);
    expect(colaStep.to).toBe('hecha');
    expect(colaStep.executed).toBe(false);

    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaBefore);
    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).toBe(headBefore);
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metaPath)).toBe(true);
  });

  it('planTaskCleanup incluye workspace Herdr solo si HERDR_ENV=1', () => {
    const base = {
      repoDir: path.join(workspace, 'projects', 'g360-cli'),
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      metadataPath: metaPath,
      colaPath,
      taskId: 'q-028c-1',
      repo: 'g360-cli',
    };
    const without = planTaskCleanup({ ...base, env: {} });
    expect(without.steps.map((s) => s.kind)).not.toContain('herdr-workspace');
    const withHerdr = planTaskCleanup({ ...base, env: { HERDR_ENV: '1' } });
    const herdrStep = withHerdr.steps.find((s) => s.kind === 'herdr-workspace');
    expect(herdrStep).toBeTruthy();
    expect(herdrStep.target).toBe('g360/g360-cli');
    expect(herdrStep.executed).toBe(false);
  });

  it('Herdr workspace close queda como string de plan sin ejecutar (no se ejecuta)', () => {
    const base = {
      repoDir: path.join(workspace, 'projects', 'g360-cli'),
      worktreeDir,
      branch: 'feat/q-028c-1-task',
      metadataPath: metaPath,
      colaPath,
      taskId: 'q-028c-1',
      repo: 'g360-cli',
    };
    const plan = planTaskCleanup({ ...base, env: { HERDR_ENV: '1' } });
    const herdrStep = plan.steps.find((s) => s.kind === 'herdr-workspace');
    expect(herdrStep.command).toBe('herdr workspace close --label "g360/g360-cli"');
    expect(typeof herdrStep.command).toBe('string');
    expect(herdrStep.executed).toBe(false);
    expect(plan.executed).toBe(false);
  });

  it('apply (--yes): commitea en la rama del worktree y pasa COLA a "en revision"', async () => {
    const calls = [];
    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(0);
    expect(res.status).toBe('ok');
    expect(res.plan.commit.executed).toBe(true);
    expect(res.plan.cola.executed).toBe(true);
    expect(res.colaAction).toBe('update');

    expect(gitSync(['rev-parse', '--abbrev-ref', 'HEAD'], worktreeDir).trim()).toBe(
      'feat/q-028c-1-task'
    );
    expect(gitSync(['log', '-1', '--pretty=%s'], worktreeDir).trim()).toBe(
      'chore(task): finish q-028c-1'
    );
    expect(gitSync(['status', '--porcelain'], worktreeDir).trim()).toBe('');

    const rows = parseColaRows(fs.readFileSync(colaPath, 'utf8'));
    const row = rows.find((r) => r.idNorm === 'q-028c-1');
    expect(row.estado).toBe(TASK_STATE_IN_REVIEW);

    // Estado transitorio también en metadata: `en revision` no bloquea nuevos
    // starts del mismo repo (solo `en curso` bloquea).
    const metaAfter = fs.readJsonSync(metaPath);
    expect(metaAfter.state).toBe(TASK_STATE_IN_REVIEW);
    expect(res.plan.metadata.executed).toBe(true);

    // Merge/push/limpieza siguen sin ejecutarse (sin escrituras remotas).
    expect(res.plan.merge.executed).toBe(false);
    expect(res.plan.push.executed).toBe(false);
    expect(res.plan.cleanup.executed).toBe(false);
    expect(fs.existsSync(worktreeDir)).toBe(true);
    expect(fs.existsSync(metaPath)).toBe(true);
  });

  it('idempotencia: re-ejecutar finish sobre "en revision" -> exit 0 sin duplicar commit', async () => {
    const first = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      runShell: fakeShell([]),
      env: {},
    });
    expect(first.exitCode).toBe(0);
    const headAfterFirst = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();
    const countAfterFirst = gitSync(['rev-list', '--count', 'HEAD'], worktreeDir).trim();

    const second = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(second.exitCode).toBe(0);
    expect(second.status).toBe('ok');
    expect(second.colaAction).toBe('unchanged');
    expect(second.plan.cola.action).toBe('unchanged');
    expect(second.plan.cola.executed).toBe(false);
    expect(second.plan.commit.changed).toBe(false);
    expect(second.plan.commit.executed).toBe(false);
    expect(second.plan.metadata.executed).toBe(false);
    expect(second.warnings.join('\n')).toMatch(/SIN_CAMBIOS/);

    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).toBe(headAfterFirst);
    expect(gitSync(['rev-list', '--count', 'HEAD'], worktreeDir).trim()).toBe(
      countAfterFirst
    );

    // Tras finish, un nuevo start del mismo repo no queda bloqueado por la
    // metadata `en revision` ni por la fila COLA `en revision`.
    const next = await startTask({
      workspaceDir: tmp,
      repo: 'g360-cli',
      taskId: 'Q-028c-2',
      env: {},
    });
    expect(next.action).toBe('created');
  });

  it('rama incorrecta (metadata.branch ≠ rama del worktree) -> exit 2', async () => {
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, branch: 'feat/otra-rama' });

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/rama/i);
  });

  it('metadatos ambiguos en varios repos -> exit 2', async () => {
    const otherTasksDir = path.join(tmp, 'projects', '.trees', 'g360-otro', '.tasks');
    fs.ensureDirSync(otherTasksDir);
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(
      path.join(otherTasksDir, 'q-028c-1.json'),
      { ...meta, repo: 'g360-otro' }
    );

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/ambiguos/i);
  });

  it('CAS concurrente: COLA cambia durante la verificación -> exit 2 sin commit', async () => {
    const headBefore = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      env: {},
      runShell: async () => {
        // Simula edición concurrente de COLA durante la verificación.
        fs.appendFileSync(colaPath, '\n<!-- editado concurrentemente -->\n', 'utf8');
        return { code: 0, stdout: 'ok', stderr: '' };
      },
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/concurrente/i);
    expect(fs.readFileSync(colaPath, 'utf8')).toContain('editado concurrentemente');
    // El preflight CAS corre antes del commit: no debe quedar commit creado.
    expect(res.plan.commit ? res.plan.commit.executed : false).toBe(false);
    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).toBe(headBefore);
    // La metadata no debe quedar como `en revision` si COLA no se aplicó.
    expect(fs.readJsonSync(metaPath).state).toBe('en curso');
  });

  it('CAS falla tras el commit -> exit 2 con estado parcial explícito', async () => {
    const colaBefore = fs.readFileSync(colaPath, 'utf8');
    const headBefore = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();

    const runGit = async (args, opts) => {
      const res = await defaultGitRunner(args, opts);
      // Simula edición concurrente justo después de crear el commit (entre el
      // preflight CAS y la escritura atómica de COLA).
      if (args.includes('commit') && res && res.code === 0) {
        fs.appendFileSync(colaPath, '\n<!-- race post-commit -->\n', 'utf8');
      }
      return res;
    };

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      env: {},
      runShell: fakeShell([]),
      runGit,
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.plan.commit.executed).toBe(true);
    expect(res.plan.cola.executed).toBe(false);
    expect(res.warnings.join('\n')).toMatch(/Estado parcial/i);
    expect(res.warnings.join('\n')).toMatch(/concurrente/i);
    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).not.toBe(headBefore);
    expect(gitSync(['log', '-1', '--pretty=%s'], worktreeDir).trim()).toBe(
      'chore(task): finish q-028c-1'
    );
    // COLA y metadata no se actualizaron; el archivo conserva la marca de la race.
    expect(fs.readFileSync(colaPath, 'utf8')).toContain('race post-commit');
    expect(fs.readFileSync(colaPath, 'utf8')).not.toBe(colaBefore);
    expect(fs.readJsonSync(metaPath).state).toBe('en curso');
  });

  // ---------------------------------------------------------------------------
  // Q-031c: segundo CAS del writeColaAtomic (seam de inyección beforeColaRename)
  // ---------------------------------------------------------------------------

  it('Q-031c: el segundo CAS detecta modificación concurrente en la ventana del hook; COLA conserva el contenido externo y no quedan temporales', async () => {
    const colaBefore = fs.readFileSync(colaPath, 'utf8');
    const contenidoExterno = '<!-- contenido externo modificado -->\n';

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      env: {},
      runShell: fakeShell([]),
      // Seam de inyección: simula otro proceso escribiendo COLA.md antes del
      // segundo CAS. Éste detecta el contenido distinto y lanza TaskError
      // sin pisar COLA.
      beforeColaRename: () => {
        fs.writeFileSync(colaPath, contenidoExterno, 'utf8');
      },
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/modificación concurrente/i);

    // COLA conserva el contenido externo (no fue pisado por el plan).
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(contenidoExterno);
    expect(fs.readFileSync(colaPath, 'utf8')).not.toBe(colaBefore);

    // No quedan temporales .COLA.md.*.tmp en el directorio de proyectos.
    const proyectosDir = path.join(tmp, 'projects');
    const temporales = fs
      .readdirSync(proyectosDir)
      .filter((n) => n.startsWith('.COLA.md.') && n.endsWith('.tmp'));
    expect(temporales).toEqual([]);
  });

  it('finishAction --remote sin --yes intenta el plan remoto (ya no es "pendiente")', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', { remote: true });
      // --remote sin --yes intenta el plan remoto; como este test no monta
      // workspace, falla en el preflight del contexto (exit 2) pero el mensaje
      // ya no es "Q-028c-2b: finish remoto pendiente".
      expect(code).toBe(2);
      expect(String(errSpy.mock.calls[0][0])).not.toMatch(/pendiente|Q-028c-2b/i);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('finishAction mapea --verify-timeout (options.verifyTimeout) al runner', async () => {
    const seen = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', {
        dir: workspace,
        dryRun: true,
        verifyTimeout: '4321',
        runShell: async (cmd, opts) => {
          seen.push({ cmd, timeoutMs: opts && opts.timeoutMs });
          return { code: 0, stdout: 'ok', stderr: '' };
        },
      });
      expect(code).toBe(0);
      expect(seen).toHaveLength(1);
      expect(seen[0].timeoutMs).toBe(4321);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('finishAction acepta también verifyTimeoutMs (llamada programática)', async () => {
    const seen = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await finishAction('Q-028c-1', {
        dir: workspace,
        dryRun: true,
        verifyTimeoutMs: 1234,
        runShell: async (cmd, opts) => {
          seen.push(opts && opts.timeoutMs);
          return { code: 0, stdout: 'ok', stderr: '' };
        },
      });
      expect(code).toBe(0);
      expect(seen).toEqual([1234]);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('verificación falla -> exit 2, sin commit y COLA queda "en curso"', async () => {
    const colaBefore = fs.readFileSync(colaPath, 'utf8');
    const headBefore = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      runShell: async () => ({ code: 1, stdout: '', stderr: 'fallo de test' }),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.plan.verify.ok).toBe(false);
    expect(res.plan.commit).toBeNull();
    expect(res.warnings.join('\n')).toMatch(/Verificación falló/i);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaBefore);
    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).toBe(headBefore);
  });

  it('verificación con salida extensa: trunca stdout/stderr a las últimas ~30 líneas en plan y error', async () => {
    const many = Array.from({ length: 200 }, (_, i) => `linea-${i + 1}`).join('\n');

    const ok = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      env: {},
      runShell: async () => ({ code: 0, stdout: many, stderr: many }),
    });
    expect(ok.exitCode).toBe(0);
    for (const field of ['stdout', 'stderr']) {
      const out = ok.plan.verify[field];
      expect(out.length).toBeLessThan(many.length);
      expect(out).toMatch(/^\[\.\.\. 170 líneas omitidas \.\.\.\]/);
      expect(out.split('\n')).toHaveLength(31);
      expect(out).toContain('linea-200');
      expect(out).not.toContain('linea-170');
    }

    const failed = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      env: {},
      runShell: async () => ({ code: 1, stdout: many, stderr: many }),
    });
    expect(failed.exitCode).toBe(2);
    expect(failed.status).toBe('error');
    const warning = failed.warnings.join('\n');
    expect(warning).toMatch(/Verificación falló/i);
    expect(warning).toMatch(/l[íi]neas omitidas/i);
    expect(warning).toContain('linea-200');
    expect(warning).not.toContain('linea-170');
    expect(warning.length).toBeLessThan(many.length);
  });

  it('verificación con timeout (timedOut) -> exit 2, sin commit ni COLA', async () => {
    const colaBefore = fs.readFileSync(colaPath, 'utf8');
    const headBefore = gitSync(['rev-parse', 'HEAD'], worktreeDir).trim();

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: false,
      yes: true,
      runShell: async () => ({ code: 0, timedOut: true, stdout: '', stderr: '' }),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.plan.verify.ok).toBe(false);
    expect(res.plan.verify.timedOut).toBe(true);
    expect(res.plan.commit).toBeNull();
    expect(res.warnings.join('\n')).toMatch(/timeout/i);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaBefore);
    expect(gitSync(['rev-parse', 'HEAD'], worktreeDir).trim()).toBe(headBefore);
  });

  it('verifyTimeoutMs se pasa al runner (default 600000)', async () => {
    const seen = [];
    const runShell = async (cmd, opts) => {
      seen.push(opts && opts.timeoutMs);
      return { code: 0, stdout: 'ok', stderr: '' };
    };

    const custom = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      verifyTimeoutMs: 4321,
      runShell,
    });
    expect(custom.exitCode).toBe(0);
    expect(seen[0]).toBe(4321);

    const byDefault = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell,
    });
    expect(byDefault.exitCode).toBe(0);
    expect(seen[1]).toBe(600000);
  });

  it('meta.worktree fuera de projects/.trees/<repo> -> exit 2', async () => {
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, worktree: tmp });
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/Worktree/i);
    expect(calls).toHaveLength(0);
  });

  it('meta.worktree dentro de .trees/<otro-repo> (fuera de .trees/<repo>) -> exit 2', async () => {
    const otroDir = path.join(tmp, 'projects', '.trees', 'g360-otro', 'wt');
    fs.ensureDirSync(otroDir);
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, worktree: otroDir });
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/fuera del workspace/i);
    expect(calls).toHaveLength(0);
  });

  it('plan.merge: targetBranch/note; sin warning si el checkout está en main', async () => {
    const repoDir = path.join(workspace, 'projects', 'g360-cli');
    const head = gitSync(['rev-parse', '--abbrev-ref', 'HEAD'], repoDir).trim();
    if (head !== 'main') gitSync(['branch', '-M', 'main'], repoDir);

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(res.exitCode).toBe(0);
    expect(res.plan.merge.targetBranch).toBe('main');
    expect(res.plan.merge.checkoutBranch).toBe('main');
    expect(res.plan.merge.checkoutMatchesTarget).toBe(true);
    expect(res.plan.merge.note).toMatch(/main/);
    expect(res.plan.merge.executed).toBe(false);
    expect(res.warnings.join('\n')).not.toMatch(/checkout no está en la rama de la tarea/);
  });

  it('plan.merge: checkout en otra rama -> warning y el plan asume main', async () => {
    const repoDir = path.join(workspace, 'projects', 'g360-cli');
    const head = gitSync(['rev-parse', '--abbrev-ref', 'HEAD'], repoDir).trim();
    if (head !== 'develop') gitSync(['branch', '-M', 'develop'], repoDir);

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(res.exitCode).toBe(0);
    expect(res.plan.merge.checkoutBranch).toBe('develop');
    expect(res.plan.merge.checkoutMatchesTarget).toBe(false);
    expect(res.plan.merge.targetBranch).toBe('main');
    expect(res.plan.merge.note).toMatch(/checkout no está en la rama de la tarea; el plan asume main/);
    expect(res.warnings.join('\n')).toMatch(
      /checkout no está en la rama de la tarea; el plan asume main/
    );
    expect(res.plan.merge.executed).toBe(false);
  });

  it('plan.merge: targetBranch se resuelve desde origin/HEAD (no hardcodeado a main)', async () => {
    const repoDir = path.join(workspace, 'projects', 'g360-cli');
    gitSync(
      ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk'],
      repoDir
    );
    const head = gitSync(['rev-parse', '--abbrev-ref', 'HEAD'], repoDir).trim();
    if (head !== 'trunk') gitSync(['branch', '-M', 'trunk'], repoDir);

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell([]),
      env: {},
    });

    expect(res.exitCode).toBe(0);
    expect(res.plan.merge.targetBranch).toBe('trunk');
    expect(res.plan.merge.targetBranchSource).toBe('origin/HEAD');
    expect(res.plan.merge.checkoutBranch).toBe('trunk');
    expect(res.plan.merge.checkoutMatchesTarget).toBe(true);
    expect(res.plan.merge.note).toMatch(/trunk \(resuelto desde origin\/HEAD\)/);
    expect(res.warnings.join('\n')).not.toMatch(/checkout no está en la rama de la tarea/);
  });

  it('meta.worktree relativo -> exit 2', async () => {
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, worktree: path.join('.trees', 'g360-cli', 'x') });
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/absoluta/i);
    expect(calls).toHaveLength(0);
  });

  it('meta.worktree symlink/junction dentro de .trees/<repo> -> exit 2', async () => {
    const linkPath = path.join(tmp, 'projects', '.trees', 'g360-cli', 'wt-junction');
    fs.symlinkSync(worktreeDir, linkPath, 'junction');
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, worktree: linkPath });
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/symlink\/junction/i);
    expect(calls).toHaveLength(0);
  });

  it('meta.worktree con componente intermedio junction -> exit 2', async () => {
    const outside = path.join(tmp, 'outside-target');
    const nested = path.join(outside, 'nested');
    fs.ensureDirSync(nested);
    const linkDir = path.join(tmp, 'projects', '.trees', 'g360-cli', 'link-intermedio');
    fs.symlinkSync(outside, linkDir, 'junction');
    const meta = fs.readJsonSync(metaPath);
    fs.writeJsonSync(metaPath, { ...meta, worktree: path.join(linkDir, 'nested') });
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/symlink\/junction/i);
    expect(calls).toHaveLength(0);
  });

  it('COLA sin columna Estado en el header -> exit 2 con error claro', async () => {
    const content = fs.readFileSync(colaPath, 'utf8');
    const lines = content.split('\n');
    const headerIdx = lines.findIndex((l) => /^\|\s*ID\s*\|\s*Repo\s*\|/.test(l));
    expect(headerIdx).toBeGreaterThanOrEqual(0);
    lines[headerIdx] = lines[headerIdx].replace(/\|\s*Estado\s*\|$/, '| Fase |');
    expect(lines[headerIdx]).not.toMatch(/estado/i);
    fs.writeFileSync(colaPath, lines.join('\n'), 'utf8');
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/Estado/i);
    expect(calls).toHaveLength(0);
  });

  it('COLA sin header: no cae a la última columna aunque diga "en curso" -> exit 2', async () => {
    fs.writeFileSync(
      colaPath,
      ['# COLA', '', '| Q-028c-1 | g360-cli | en curso |', ''].join('\n'),
      'utf8'
    );
    const calls = [];

    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/header "ID" y "Estado"|columna Estado/i);
    expect(calls).toHaveLength(0);
  });

  it('defaultShellRunner ejecuta el comando, captura salida y propaga exit code', async () => {
    const ok = await defaultShellRunner('node -e "console.log(\'hola-runner\')"');
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain('hola-runner');
    expect(ok.timedOut).toBeFalsy();

    const bad = await defaultShellRunner(
      'node -e "console.log(\'out-runner\'); console.error(\'err-runner\'); process.exit(3)"'
    );
    expect(bad.code).toBe(3);
    expect(bad.stdout).toContain('out-runner');
    expect(bad.stderr).toContain('err-runner');
    expect(bad.timedOut).toBeFalsy();
  });

  it('defaultShellRunner marca timedOut y mata el proceso al superar timeoutMs', async () => {
    const res = await defaultShellRunner('node -e "setTimeout(() => {}, 5000)"', {
      timeoutMs: 150,
    });
    expect(res.timedOut).toBe(true);
    expect(res.code).toBe(124);
    expect(res.stderr).toMatch(/timeout de 150ms/);
  });

  it('defaultShellRunner timeout mata el árbol de procesos (hijos incluidos)', async () => {
    const dir = path.join(tmp, 'timeout-tree');
    fs.ensureDirSync(dir);
    const scriptPath = path.join(dir, 'sleep-tree.js');
    const pidFile = path.join(dir, 'root.pid');
    const childPidFile = path.join(dir, 'child.pid');
    const childCode = [
      "require('node:fs').writeFileSync(process.argv[process.argv.length - 1], String(process.pid));",
      // Mantiene vivo el hijo para que el runner lo mate tras timeoutMs (2000ms).
      'setTimeout(() => {}, 9e4);',
    ].join(' ');
    const script = [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      'const pidFile = process.argv[2];',
      'const childPidFile = process.argv[3];',
      `const child = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}, childPidFile], { stdio: 'ignore' });`,
      'fs.writeFileSync(pidFile, String(process.pid));',
      // Mantiene vivo el root para que el runner lo mate tras timeoutMs (2000ms).
      'setTimeout(() => {}, 9e4);',
    ].join('\n');
    fs.writeFileSync(scriptPath, script, 'utf8');

    const startedAt = Date.now();
    const res = await defaultShellRunner(`node "${scriptPath}" "${pidFile}" "${childPidFile}"`, {
      timeoutMs: 2000,
    });
    const elapsed = Date.now() - startedAt;

    expect(res.timedOut).toBe(true);
    expect(res.code).toBe(124);
    expect(elapsed).toBeLessThan(8000);

    expect(fs.existsSync(pidFile)).toBe(true);
    expect(fs.existsSync(childPidFile)).toBe(true);
    const rootPid = Number(fs.readFileSync(pidFile, 'utf8'));
    const childPid = Number(fs.readFileSync(childPidFile, 'utf8'));
    expect(rootPid).toBeGreaterThan(0);
    expect(childPid).toBeGreaterThan(0);

    const isAlive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return Boolean(err && err.code === 'EPERM');
      }
    };
    const waitDead = async (pid) => {
      for (let i = 0; i < 30; i++) {
        if (!isAlive(pid)) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };

    expect(await waitDead(rootPid)).toBe(true);
    expect(await waitDead(childPid)).toBe(true);
  });

  it('sin --yes y sin dry-run -> exit 2 sin ejecutar verificación', async () => {
    const calls = [];
    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(calls).toHaveLength(0);
    expect(res.plan.verify).toBeNull();
    expect(res.warnings.join('\n')).toMatch(/--yes|dry-run/i);
  });

  it('metadatos ausentes -> exit 2 con mensaje accionable', async () => {
    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-999',
      dryRun: true,
      runShell: fakeShell([]),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(res.warnings.join('\n')).toMatch(/metadatos/i);
    expect(res.warnings.join('\n')).toMatch(/g360 task start/i);
  });

  it('verifyCmd explícito pisa el comando declarado en AGENTS.md', async () => {
    const calls = [];
    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      verifyCmd: 'node --version',
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(0);
    expect(calls.map((c) => c.cmd)).toEqual(['node --version']);
    expect(res.plan.verify.cmd).toBe('node --version');
  });

  it('AGENTS.md sin comando de verificación y sin --verify -> exit 2', async () => {
    fs.writeFileSync(path.join(worktreeDir, 'AGENTS.md'), '# AGENTS.md\n\nSin seccion.\n', 'utf8');
    const calls = [];
    const res = await finishTask({
      workspaceDir: workspace,
      taskId: 'Q-028c-1',
      dryRun: true,
      runShell: fakeShell(calls),
    });

    expect(res.exitCode).toBe(2);
    expect(res.status).toBe('error');
    expect(calls).toHaveLength(0);
    expect(res.warnings.join('\n')).toMatch(/AGENTS\.md|--verify/i);
  });

  it('extractVerifyCommand une varias líneas con && e ignora comentarios', () => {
    const text = [
      '# Repo',
      '',
      '## Verificación',
      '',
      '```bash',
      '# comentario',
      'npm ci',
      'npm test',
      '```',
    ].join('\n');
    expect(extractVerifyCommand(text)).toBe('npm ci && npm test');
    expect(extractVerifyCommand('# Repo\n\n## Otra\n\n```bash\nnpm test\n```')).toBeNull();
  });
});
