/**
 * @file src/commands/task.test.js
 * @description Tests para `g360 task start|status` (Q-028c-1, Nivel B, M).
 *
 * Todo se ejecuta sobre directorios temporales reales con `fs.mkdtemp` (sin
 * `vi.mock('fs')` ni `vi.mock('fs-extra')`). La integración usa git real
 * offline (`git init` + commit en un repo temporal) y además hay un test con
 * `runGit` inyectado para CI sin git. No hay `it.skip` ni tests que fuercen
 * verde.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { spawn, spawnSync } from 'child_process';

import {
  TaskError,
  normalizeTaskId,
  validateRepoName,
  validateBranchSyntax,
  isWindowsReservedName,
  planColaInProgress,
  parseColaRows,
  parseWorktreeListPorcelain,
  startTask,
  statusTask,
  defaultGitRunner,
  defaultHerdrAdapter,
  TASK_HERDR_TIMEOUT_MS,
} from '../lib/task.js';

const CLI = path.join(process.cwd(), 'src', 'cli.js');
const FIXTURE = path.join(process.cwd(), 'tests', 'fixtures', 'cola-mini.md');
const FIXTURE_COLA = fs.readFileSync(FIXTURE, 'utf8');

let tmp;
let workspace;
let projectsDir;
let colaPath;
let repoDir;
let metaPath;

// ---------------------------------------------------------------------------
// Helpers de fixture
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
  gitSync(['add', 'README.md'], dir);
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
  const repo = path.join(projects, 'g360-cli');
  initGitRepo(repo);
  return { projects, trees, cola: path.join(projects, 'COLA.md'), repo };
}

function runCli(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: opts.cwd ?? workspace,
      env: { ...process.env, HERDR_ENV: '', ...(opts.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (err += d.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

function normPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-test-'));
  workspace = tmp;
  const ws = makeWorkspace(tmp);
  projectsDir = ws.projects;
  colaPath = ws.cola;
  repoDir = ws.repo;
  metaPath = path.join(projectsDir, '.trees', 'g360-cli', '.tasks', 'q-028c-1.json');
});

afterEach(async () => {
  await fs.remove(tmp);
});

// ---------------------------------------------------------------------------
// Normalización y validación (ADV-04, ADV-05)
// ---------------------------------------------------------------------------

describe('task-id y validación de nombres', () => {
  it('normaliza task-id: lowercase, no-alfanuméricos -> -, colapsa -+, trim -', () => {
    expect(normalizeTaskId('Q-028c-1')).toBe('q-028c-1');
    expect(normalizeTaskId('  Q__028c...1  ')).toBe('q-028c-1');
    expect(normalizeTaskId('A/B C')).toBe('a-b-c');
    expect(() => normalizeTaskId('***')).toThrow(TaskError);
    expect(() => normalizeTaskId('   ')).toThrow(TaskError);
  });

  it('rechaza nombres reservados de Windows en repo y en cada segmento de rama', () => {
    const reserved = ['CON', 'con', 'Prn', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9'];
    for (const name of reserved) {
      expect(isWindowsReservedName(name)).toBe(true);
      expect(() => validateRepoName(name)).toThrow(/reservado|inválido/i);
      expect(() => validateBranchSyntax(`feat/${name}`)).toThrow(/reservado|inválido/i);
    }
    expect(isWindowsReservedName('CON.txt')).toBe(true);
    expect(isWindowsReservedName('console')).toBe(false);
  });

  it('exige repo en kebab-case minúsculas (rechaza mayúsculas y case distinto)', () => {
    for (const badRepo of ['G360-CLI', 'Repo', 'g360Mtc', 'repo_a', 'repo.x', 're--po', 'repo-']) {
      expect(() => validateRepoName(badRepo)).toThrow(TaskError);
    }
    expect(() => validateRepoName('g360-cli')).not.toThrow();
    expect(() => validateRepoName('g360-order-xlsx-2')).not.toThrow();
  });

  it('rechaza traversal, separadores y caracteres inválidos en repo/rama', () => {
    for (const badRepo of ['..', '.', '../x', 'a/b', 'a\\b', 'a b', '-x', '.hidden', 'CON']) {
      expect(() => validateRepoName(badRepo)).toThrow(TaskError);
    }
    for (const badBranch of [
      'feat/../x',
      '/feat/x',
      'feat//x',
      '-feat',
      'feat/x.lock',
      'feat/x y',
      'feat/x~1',
      'feat/.hidden',
      'feat/CON',
    ]) {
      expect(() => validateBranchSyntax(badBranch)).toThrow(TaskError);
    }
    expect(() => validateBranchSyntax('feat/q-028c-1-task')).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Resolución de workspace ascendiendo hasta workspace.json v1
// ---------------------------------------------------------------------------

describe('resolución de workspace', () => {
  it('asciende desde un subdirectorio hasta workspace.json v1 y valida layout', async () => {
    const nested = path.join(projectsDir, 'sub', 'dir');
    fs.ensureDirSync(nested);
    const status = await statusTask({ workspaceDir: nested });
    expect(status.exitCode).toBe(0);
    expect(normPath(status.workspaceDir)).toBe(normPath(workspace));

    const start = await startTask({
      workspaceDir: path.join(workspace, 'projects'),
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(start.exitCode).toBe(0);
    expect(start.action).toBe('created');
    expect(normPath(start.worktreeDir)).toBe(
      normPath(path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task'))
    );
  });

  it('sin workspace.json v1 ascendente -> TaskError (exit 2)', async () => {
    const orphan = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-orphan-'));
    try {
      fs.ensureDirSync(path.join(orphan, 'projects', '.trees'));
      fs.writeFileSync(path.join(orphan, 'projects', 'COLA.md'), FIXTURE_COLA, 'utf8');
      await expect(statusTask({ workspaceDir: orphan })).rejects.toThrow(/workspace\.json/i);
      await expect(
        startTask({ workspaceDir: orphan, repo: 'g360-cli', taskId: 'Q-1', env: {} })
      ).rejects.toThrow(/workspace\.json/i);
    } finally {
      await fs.remove(orphan);
    }
  });

  it('workspace.json inválido (versión distinta) -> TaskError', async () => {
    const orphan = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-badmanifest-'));
    try {
      fs.ensureDirSync(path.join(orphan, 'projects', '.trees'));
      fs.writeFileSync(path.join(orphan, 'projects', 'COLA.md'), FIXTURE_COLA, 'utf8');
      fs.writeJsonSync(path.join(orphan, 'workspace.json'), { version: 99, name: 'x', remote: '' });
      await expect(statusTask({ workspaceDir: orphan })).rejects.toThrow(/workspace\.json inválido/i);
    } finally {
      await fs.remove(orphan);
    }
  });

  it('resolveWorkspace acepta workspace.json v2 con repos[] válido', async () => {
    const v2 = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-v2-'));
    try {
      fs.ensureDirSync(path.join(v2, 'projects', '.trees'));
      fs.writeFileSync(path.join(v2, 'projects', 'COLA.md'), FIXTURE_COLA, 'utf8');
      fs.writeJsonSync(path.join(v2, 'workspace.json'), {
        version: 2,
        name: 'mi-workspace',
        remote: '',
        repos: [
          { name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' },
          { name: 'Repo-B', url: 'git@github.com:carloscus/repo-b.git', branch: 'main' },
        ],
      });
      const res = await statusTask({ workspaceDir: v2 });
      expect(res.exitCode).toBe(0);
      expect(normPath(res.workspaceDir)).toBe(normPath(v2));
    } finally {
      await fs.remove(v2);
    }
  });

  it('task rechaza v2 sin repos[] => TaskError (workspace.json inválido)', async () => {
    const badV2 = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-badv2-'));
    try {
      fs.ensureDirSync(path.join(badV2, 'projects', '.trees'));
      fs.writeFileSync(path.join(badV2, 'projects', 'COLA.md'), FIXTURE_COLA, 'utf8');
      fs.writeJsonSync(path.join(badV2, 'workspace.json'), {
        version: 2,
        name: 'mi-workspace',
        remote: '',
        // v2 requiere repos[]: su ausencia invalida el manifiesto
      });
      await expect(statusTask({ workspaceDir: badV2 })).rejects.toThrow(/workspace\.json inválido/i);
      await expect(
        startTask({ workspaceDir: badV2, repo: 'repo-a', taskId: 'Q-1', env: {} })
      ).rejects.toThrow(/workspace\.json inválido/i);
    } finally {
      await fs.remove(badV2);
    }
  });

  it('rechaza symlink/junction en componentes padre de --dir', async () => {
    const link = path.join(tmp, 'link-workspace');
    fs.symlinkSync(workspace, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      await expect(statusTask({ workspaceDir: link })).rejects.toThrow(/symlink|junction/i);
      await expect(
        startTask({ workspaceDir: link, repo: 'g360-cli', taskId: 'Q-028c-1', env: {} })
      ).rejects.toThrow(/symlink|junction/i);
    } finally {
      await fs.remove(link);
    }
  });

  it('no recorre desde /: un ancestro symlink por encima de la raíz no invalida el workspace', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-anc-'));
    try {
      const realParent = path.join(parent, 'real');
      const wsRoot = path.join(realParent, 'ws');
      fs.ensureDirSync(wsRoot);
      makeWorkspace(wsRoot);
      const linkParent = path.join(parent, 'link-parent');
      fs.symlinkSync(realParent, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
      const viaLink = path.join(linkParent, 'ws');
      const res = await statusTask({ workspaceDir: viaLink });
      expect(res.status).toBe('ok');
      expect(res.exitCode).toBe(0);
      expect(normPath(res.workspaceDir)).toBe(normPath(viaLink));
    } finally {
      await fs.remove(parent);
    }
  });
});

// ---------------------------------------------------------------------------
// COLA real (fixture snapshot): edición in-place (ADV-01)
// ---------------------------------------------------------------------------

describe('COLA real (fixture miniatura): plan in-place', () => {
  it('actualiza SOLO la celda Estado de una fila existente sin re-serializar el archivo', () => {
    const plan = planColaInProgress(FIXTURE_COLA, { taskId: 'Q-028c-1', repo: 'g360-cli' });
    expect(plan.action).toBe('update');
    expect(plan.changed).toBe(true);

    const before = FIXTURE_COLA.split('\n');
    const after = plan.content.split('\n');
    expect(after.length).toBe(before.length);

    const idx = before.findIndex((l) => l.startsWith('| Q-028c-1 '));
    expect(idx).toBeGreaterThan(-1);
    const changed = after.map((l, i) => (l === before[i] ? null : i)).filter((i) => i !== null);
    expect(changed).toEqual([idx]);
    expect(after[idx]).toBe(before[idx].replace(/\| pendiente \|$/, '| en curso |'));
    // El resto de filas (incluidas las que están fuera de la primera tabla) intactas.
    expect(parseColaRows(plan.content).find((r) => r.idRaw === 'Q-016').estado).toBe('hecha');
  });

  it('es idempotente: si ya está en curso no cambia el contenido', () => {
    const first = planColaInProgress(FIXTURE_COLA, { taskId: 'Q-028c-1', repo: 'g360-cli' });
    const second = planColaInProgress(first.content, { taskId: 'Q-028c-1', repo: 'g360-cli' });
    expect(second.action).toBe('unchanged');
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);
  });

  it('agrega fila nueva al final de la primera tabla con header (antes del bloque suelto)', () => {
    const plan = planColaInProgress(FIXTURE_COLA, { taskId: 'Q-900', repo: 'g360-cli' });
    expect(plan.action).toBe('append');
    const before = FIXTURE_COLA.split('\n');
    const after = plan.content.split('\n');
    const newIdx = after.findIndex((l) => l.startsWith('| Q-900 '));
    const q004Idx = before.findIndex((l) => l.startsWith('| Q-004 '));
    expect(newIdx).toBe(q004Idx + 1);
    expect(after[newIdx]).toContain('| g360-cli |');
    expect(after[newIdx]).toMatch(/\| en curso \|$/);
    // Todas las líneas previas se preservan tal cual (solo se insertó una).
    expect(after.filter((_, i) => i !== newIdx)).toEqual(before);
  });

  it('agrega una tabla mínima si el archivo no tiene header', () => {
    const noHeader = '# COLA\n\nSin tabla todavia.\n';
    const plan = planColaInProgress(noHeader, { taskId: 'Q-1', repo: 'repo-a' });
    expect(plan.action).toBe('append');
    expect(plan.content).toContain('| ID | Repo | Area | Tarea |');
    expect(plan.content).toContain('| Q-1 | repo-a |');
    expect(plan.content).toMatch(/\| en curso \|\n$/);
  });

  it('detecta otra tarea en curso en el mismo repo dividiendo Repo por coma', () => {
    const busy = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-888 | g360-api, g360-cli | core | ocupada | src | - | - | - | en curso |\n| Q-005 |'
    );
    expect(() => planColaInProgress(busy, { taskId: 'Q-901', repo: 'g360-cli' })).toThrow(
      /en curso/i
    );
    // Otro repo no listado en la celda Repo no colisiona.
    expect(() => planColaInProgress(busy, { taskId: 'Q-901', repo: 'repo-a' })).not.toThrow();
  });

  it('no reinicia tareas hecha/descartada y no edita filas de otro repo', () => {
    expect(() => planColaInProgress(FIXTURE_COLA, { taskId: 'Q-005', repo: 'g360-cli' })).toThrow(
      /hecha/
    );
    expect(() => planColaInProgress(FIXTURE_COLA, { taskId: 'Q-028c-1', repo: 'otro-repo' })).toThrow(
      /no incluye/i
    );
  });

  it('respeta pipes escapados (\\|) al parsear y al reemplazar una celda', () => {
    const escaped = [
      '| ID | Repo | Area | Tarea | Archivos previstos | Depende de | Precondicion | Criterio de hecho | Estado |',
      '|----|------|------|-------|--------------------|------------|--------------|-------------------|--------|',
      '| Q-ESC | g360-cli | core | Arreglar a \\| b | src | - | - | criterio \\| con pipe | pendiente |',
      '',
    ].join('\n');

    const rows = parseColaRows(escaped);
    const row = rows.find((r) => r.idNorm === 'q-esc');
    expect(row).toBeTruthy();
    expect(row.cells.length).toBe(9);
    expect(row.cells[3]).toBe('Arreglar a | b');
    expect(row.estado).toBe('pendiente');

    const plan = planColaInProgress(escaped, { taskId: 'Q-ESC', repo: 'g360-cli' });
    expect(plan.action).toBe('update');
    expect(plan.content).toContain('Arreglar a \\| b');
    expect(plan.content).toContain('criterio \\| con pipe | en curso');
    const after = parseColaRows(plan.content).find((r) => r.idNorm === 'q-esc');
    expect(after.cells.length).toBe(9);
    expect(after.estado).toBe('en curso');
  });

  it('detecta IDs duplicados en COLA y aborta sin editar', () => {
    const dup = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-004 | g360-cli | tests | duplicada | src | - | - | - | pendiente |\n| Q-005 |'
    );
    expect(() => planColaInProgress(dup, { taskId: 'Q-999', repo: 'g360-cli' })).toThrow(
      /duplicado/i
    );
  });
});

// ---------------------------------------------------------------------------
// Integración con git real (offline)
// ---------------------------------------------------------------------------

describe('task start con git real', () => {
  it('crea worktree+rama+metadatos y deja COLA en curso; segunda invocación es idempotente', async () => {
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.status).toBe('ok');
    expect(res.action).toBe('created');
    expect(res.branch).toBe('feat/q-028c-1-task');
    expect(res.colaAction).toBe('update');

    const expectedWt = path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task');
    expect(normPath(res.worktreeDir)).toBe(normPath(expectedWt));
    expect(fs.existsSync(path.join(expectedWt, 'README.md'))).toBe(true);

    const wtList = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    const entry = wtList.find((w) => w.branch === 'feat/q-028c-1-task');
    expect(entry).toBeTruthy();
    expect(normPath(entry.path)).toBe(normPath(expectedWt));
    expect(entry.head).toBe(res.base);
    // Solo operaciones locales: el repo temporal no tiene remoto configurado.
    expect(gitSync(['remote'], repoDir).trim()).toBe('');

    const meta = fs.readJsonSync(metaPath);
    expect(meta).toMatchObject({
      version: 1,
      taskId: 'q-028c-1',
      repo: 'g360-cli',
      branch: 'feat/q-028c-1-task',
      base: res.base,
      state: 'en curso',
    });
    expect(normPath(meta.worktree)).toBe(normPath(expectedWt));

    const colaAfter = fs.readFileSync(colaPath, 'utf8');
    const beforeLines = FIXTURE_COLA.split('\n');
    const afterLines = colaAfter.split('\n');
    expect(afterLines.length).toBe(beforeLines.length);
    const changedIdx = afterLines
      .map((l, i) => (l === beforeLines[i] ? null : i))
      .filter((i) => i !== null);
    expect(changedIdx.length).toBe(1);
    expect(afterLines[changedIdx[0]]).toMatch(/\| en curso \|$/);

    // Segunda invocación: no duplica rama ni worktree, no reescribe archivos.
    const metaRaw = fs.readFileSync(metaPath, 'utf8');
    const res2 = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res2.status).toBe('ok');
    expect(res2.action).toBe('unchanged');
    expect(res2.base).toBe(res.base);
    expect(fs.readFileSync(metaPath, 'utf8')).toBe(metaRaw);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaAfter);
    const wtList2 = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    expect(wtList2.filter((w) => w.branch === 'feat/q-028c-1-task').length).toBe(1);
  });

  it('respeta --branch y --dir (raíz de workspace alternativa)', async () => {
    const otherRoot = path.join(tmp, 'otro-workspace');
    const other = makeWorkspace(otherRoot);
    const res = await startTask({
      workspaceDir: otherRoot,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      branch: 'custom/rama-x',
      env: {},
    });
    expect(res.branch).toBe('custom/rama-x');
    const expectedWt = path.join(
      other.projects,
      '.trees',
      'g360-cli',
      'custom',
      'rama-x'
    );
    expect(normPath(res.worktreeDir)).toBe(normPath(expectedWt));
    expect(fs.existsSync(path.join(expectedWt, 'README.md'))).toBe(true);
    const meta = fs.readJsonSync(
      path.join(other.projects, '.trees', 'g360-cli', '.tasks', 'q-028c-1.json')
    );
    expect(meta.branch).toBe('custom/rama-x');
    expect(fs.readFileSync(other.cola, 'utf8')).toMatch(/\| en curso \|/);
  });

  it('ADV-07: si HEAD cambia después del start, la segunda invocación es exitosa con warning BASE_CHANGED', async () => {
    const first = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(first.action).toBe('created');
    fs.writeFileSync(path.join(repoDir, 'nuevo.txt'), 'cambio\n', 'utf8');
    gitSync(['add', 'nuevo.txt'], repoDir);
    gitSync(['commit', '-q', '-m', 'avance main'], repoDir);

    const again = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(again.exitCode).toBe(0);
    expect(again.action).toBe('unchanged');
    // No se re-deriva la base registrada.
    expect(again.base).toBe(first.base);
    expect(again.warnings.some((w) => /BASE_CHANGED/.test(w))).toBe(true);
    // El worktree y la rama no se duplican.
    const wtList = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    expect(wtList.filter((w) => w.branch === 'feat/q-028c-1-task').length).toBe(1);
  });

  it('ADV-07: con HEAD cambiado, la auto-reparación de worktree faltante sigue y reporta BASE_CHANGED', async () => {
    const first = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(first.action).toBe('created');
    const expectedWt = path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task');
    fs.removeSync(expectedWt);
    gitSync(['worktree', 'prune'], repoDir);
    fs.writeFileSync(path.join(repoDir, 'nuevo.txt'), 'cambio\n', 'utf8');
    gitSync(['add', 'nuevo.txt'], repoDir);
    gitSync(['commit', '-q', '-m', 'avance main'], repoDir);

    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.exitCode).toBe(0);
    expect(res.action).toBe('repaired');
    expect(res.base).toBe(first.base);
    expect(res.warnings.some((w) => /BASE_CHANGED/.test(w))).toBe(true);
    expect(fs.existsSync(path.join(expectedWt, 'README.md'))).toBe(true);
  });

  it('idempotencia con --branch distinta aborta como identidad no reconciliable', async () => {
    await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    await expect(
      startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-028c-1',
        branch: 'otra/rama',
        env: {},
      })
    ).rejects.toThrow(/ya fue iniciada con rama/i);
  });

  it('aborta si ya hay otra tarea en curso en el mismo repo (COLA y metadatos)', async () => {
    const busy = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-888 | g360-api, g360-cli | core | ocupada | src | - | - | - | en curso |\n| Q-005 |'
    );
    fs.writeFileSync(colaPath, busy, 'utf8');
    await expect(
      startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-901', env: {} })
    ).rejects.toThrow(/en curso/i);
    expect(
      fs.existsSync(path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-901-task'))
    ).toBe(false);

    fs.writeFileSync(colaPath, FIXTURE_COLA, 'utf8');
    await startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-028c-1', env: {} });
    await expect(
      startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-900', env: {} })
    ).rejects.toThrow(/en curso|Ya existe metadatos/i);
  });

  it('ADV-06: repo inexistente o sin .git -> error accionable con g360 workspace bootstrap', async () => {
    await expect(
      startTask({ workspaceDir: workspace, repo: 'no-existe', taskId: 'Q-1', env: {} })
    ).rejects.toThrow(/g360 workspace bootstrap/);
    fs.ensureDirSync(path.join(projectsDir, 'no-git'));
    await expect(
      startTask({ workspaceDir: workspace, repo: 'no-git', taskId: 'Q-1', env: {} })
    ).rejects.toThrow(/g360 workspace bootstrap/);
  });

  it('criterio 3: rama existente sin worktree -> crea worktree sobre la rama y completa metadatos/COLA', async () => {
    gitSync(['branch', 'feat/q-028c-1-task'], repoDir);
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.status).toBe('ok');
    expect(res.action).toBe('repaired');
    expect(res.exitCode).toBe(0);
    const expectedWt = path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task');
    expect(fs.existsSync(path.join(expectedWt, 'README.md'))).toBe(true);
    const wtList = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    const entry = wtList.find((w) => w.branch === 'feat/q-028c-1-task');
    expect(entry).toBeTruthy();
    expect(normPath(entry.path)).toBe(normPath(expectedWt));
    expect(fs.existsSync(metaPath)).toBe(true);
    expect(fs.readFileSync(colaPath, 'utf8')).toMatch(/\| en curso \|/);
  });

  it('criterio 3: worktree+rama existentes sin metadatos -> completa metadatos y COLA', async () => {
    const first = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(first.action).toBe('created');
    fs.removeSync(metaPath);
    fs.writeFileSync(colaPath, FIXTURE_COLA, 'utf8');

    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.action).toBe('repaired');
    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(metaPath)).toBe(true);
    expect(fs.readJsonSync(metaPath).taskId).toBe('q-028c-1');
    expect(fs.readFileSync(colaPath, 'utf8')).toMatch(/\| en curso \|/);
  });

  it('criterio 3: metadatos presentes con rama sin worktree -> recrea el worktree', async () => {
    const first = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(first.action).toBe('created');
    const expectedWt = path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task');
    fs.removeSync(expectedWt);
    gitSync(['worktree', 'prune'], repoDir);

    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.action).toBe('repaired');
    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(path.join(expectedWt, 'README.md'))).toBe(true);
    const wtList = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    expect(wtList.some((w) => w.branch === 'feat/q-028c-1-task')).toBe(true);
  });

  it('rechaza destino ocupado registrado en Git sin duplicar worktree', async () => {
    const expectedWt = path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task');
    gitSync(['worktree', 'add', '-b', 'otra/rama', expectedWt], repoDir);
    await expect(
      startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-028c-1', env: {} })
    ).rejects.toThrow(/worktree registrado|destino del worktree ya existe/i);
    expect(fs.existsSync(metaPath)).toBe(false);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(FIXTURE_COLA);
  });

  it('metadatos históricos (hecha) de otra tarea no bloquean; solo bloquea en curso', async () => {
    const tasksDir = path.join(projectsDir, '.trees', 'g360-cli', '.tasks');
    fs.ensureDirSync(tasksDir);
    fs.writeJsonSync(path.join(tasksDir, 'q-vieja.json'), {
      version: 1,
      taskId: 'q-vieja',
      repo: 'g360-cli',
      branch: 'feat/q-vieja-task',
      base: 'a'.repeat(40),
      worktree: path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-vieja-task'),
      state: 'hecha',
    });
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.action).toBe('created');
  });

  it('ADV-11: --dry-run valida y planifica sin crear archivos/dirs/ramas ni invocar Herdr', async () => {
    let herdrCalled = false;
    const beforeCola = fs.readFileSync(colaPath, 'utf8');
    const beforeWorktrees = gitSync(['worktree', 'list', '--porcelain'], repoDir);
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      dryRun: true,
      env: { HERDR_ENV: '1' },
      herdr: async () => {
        herdrCalled = true;
        return { ok: true };
      },
    });
    expect(res.status).toBe('dry-run');
    expect(res.action).toBe('would-create');
    expect(res.colaAction).toBe('update');
    expect(res.warnings).toEqual([]);
    expect(herdrCalled).toBe(false);
    expect(fs.existsSync(path.join(projectsDir, '.trees', 'g360-cli'))).toBe(false);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(beforeCola);
    expect(gitSync(['worktree', 'list', '--porcelain'], repoDir)).toBe(beforeWorktrees);
    const ref = spawnSync(
      'git',
      ['show-ref', '--verify', '--quiet', 'refs/heads/feat/q-028c-1-task'],
      { cwd: repoDir, windowsHide: true }
    );
    expect(ref.status).not.toBe(0);
  });

  it('preserva el modo de COLA.md al reemplazar atómicamente (temp+rename)', async () => {
    fs.chmodSync(colaPath, 0o640);
    const beforeMode = fs.statSync(colaPath).mode & 0o777;
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.exitCode).toBe(0);
    expect(fs.readFileSync(colaPath, 'utf8')).toMatch(/\| en curso \|/);
    expect(fs.statSync(colaPath).mode & 0o777).toBe(beforeMode);
  });

  it('ADV-08: modificación concurrente de COLA entre lectura y escritura -> error claro', async () => {
    const wrapped = async (args, opts) => {
      const res = await defaultGitRunner(args, opts);
      if (
        res.code === 0 &&
        args.includes('worktree') &&
        args.includes('add') &&
        args.includes('-b')
      ) {
        fs.appendFileSync(colaPath, '\n- cambio concurrente\n', 'utf8');
      }
      return res;
    };
    await expect(
      startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-028c-1',
        runGit: wrapped,
        env: {},
      })
    ).rejects.toThrow(/modificación concurrente/i);
  });

  // ---------------------------------------------------------------------------
  // Q-031c: segundo CAS del applyColaPlan (seam de inyección beforeColaRename)
  // ---------------------------------------------------------------------------

  it('Q-031c: el segundo CAS detecta modificación concurrente en la ventana del hook; COLA conserva el contenido externo y no quedan temporales', async () => {
    const colaBefore = fs.readFileSync(colaPath, 'utf8');

    await expect(
      startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-031c-1',
        env: {},
        // Seam de inyección: simula otro proceso escribiendo COLA.md en la
        // ventana antes del segundo CAS. Éste detecta el contenido distinto y
        // lanza TaskError sin pisar COLA.
        beforeColaRename: () => {
          fs.writeFileSync(colaPath, '<!-- contenido externo modificado -->\n', 'utf8');
        },
      })
    ).rejects.toThrow(/modificación concurrente/i);

    // COLA conserva el contenido externo (no fue pisado por el plan).
    expect(fs.readFileSync(colaPath, 'utf8')).toBe('<!-- contenido externo modificado -->\n');
    expect(fs.readFileSync(colaPath, 'utf8')).not.toBe(colaBefore);

    // No quedan temporales .COLA.md.*.tmp en el directorio de proyectos.
    const temporales = fs
      .readdirSync(projectsDir)
      .filter((n) => n.startsWith('.COLA.md.') && n.endsWith('.tmp'));
    expect(temporales).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // Q-031a: ID canónico de la COLA y warning de alias
  // ---------------------------------------------------------------------------

  describe('Q-031a: ID canónico de la COLA y warning de alias', () => {
    it('COLA con fila Q_1 (pendiente) + start Q-1 -> usa Q_1 como displayId, no renombra la fila, warn de alias', async () => {
      const metaQ1 = path.join(projectsDir, '.trees', 'g360-cli', '.tasks', 'q-1.json');
      const colaConQ1 = FIXTURE_COLA.replace(
        '| Q-005 |',
        '| Q_1 | g360-cli | tests | tarea alias Q | src | - | - | - | pendiente |\n| Q-005 |'
      );
      fs.writeFileSync(colaPath, colaConQ1, 'utf8');

      const res = await startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-1',
        env: {},
      });

      expect(res.exitCode).toBe(0);
      expect(res.status).toBe('ok');
      expect(res.action).toBe('created');
      expect(res.taskId).toBe('q-1');
      // El displayId es el de la COLA (Q_1), no el alias del input (Q-1)
      expect(res.displayId).toBe('Q_1');

      // La fila en COLA sigue con el ID Q_1 (no se renombra a Q-1) y pasó a en curso
      const colaAfter = fs.readFileSync(colaPath, 'utf8');
      const filaQ1 = colaAfter.split('\n').find((l) => l.startsWith('| Q_1 '));
      expect(filaQ1).toBeTruthy();
      expect(filaQ1).toMatch(/\| en curso \|$/);
      expect(colaAfter.split('\n').find((l) => l.startsWith('| Q-1 '))).toBeUndefined();

      // Los metadatos usan el displayId de la COLA
      const meta = fs.readJsonSync(metaQ1);
      expect(meta.displayId).toBe('Q_1');
      expect(meta.taskId).toBe('q-1');

      // Warning explícito de alias
      expect(res.warnings.some((w) => /alias/.test(w))).toBe(true);
      expect(
        res.warnings.some(
          (w) => /Q-1/.test(w) && /Q_1/.test(w) && /COLA/.test(w)
        )
      ).toBe(true);
    });

    it('COLA con filas Q_1 y Q-1 -> TaskError de duplicado (assertNoDuplicateColaIds)', async () => {
      const metaQ1 = path.join(projectsDir, '.trees', 'g360-cli', '.tasks', 'q-1.json');
      const colaDup = FIXTURE_COLA.replace(
        '| Q-005 |',
        '| Q_1 | g360-cli | tests | primera | src | - | - | - | pendiente |\n| Q-005 |'
      );
      const colaDup2 = colaDup.replace(
        '| Q-005 |',
        '| Q-1 | g360-cli | tests | segunda | src | - | - | - | pendiente |\n| Q-005 |'
      );
      fs.writeFileSync(colaPath, colaDup2, 'utf8');

      await expect(
        startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-1', env: {} })
      ).rejects.toThrow(/duplicado/i);
      // No se creó worktree ni metadatos
      expect(fs.existsSync(metaQ1)).toBe(false);
      expect(
        fs.existsSync(path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-1-task'))
      ).toBe(false);
    });

    it('sin alias: fila Q-1 + input Q-1 (mismo raw) -> sin warning, displayId Q-1', async () => {
      const metaQ1 = path.join(projectsDir, '.trees', 'g360-cli', '.tasks', 'q-1.json');
      const colaConQ1 = FIXTURE_COLA.replace(
        '| Q-005 |',
        '| Q-1 | g360-cli | tests | tarea sin alias | src | - | - | - | pendiente |\n| Q-005 |'
      );
      fs.writeFileSync(colaPath, colaConQ1, 'utf8');

      const res = await startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-1',
        env: {},
      });

      expect(res.exitCode).toBe(0);
      expect(res.displayId).toBe('Q-1');
      expect(res.warnings.some((w) => /alias/.test(w))).toBe(false);
      const meta = fs.readJsonSync(metaQ1);
      expect(meta.displayId).toBe('Q-1');
    });

    it('tarea nueva (sin fila previa) -> sin warning de alias, displayId del input', async () => {
      // COLA limpio (solo FIXTURE_COLA, sin Q-1), input Q-901 nuevo
      fs.writeFileSync(colaPath, FIXTURE_COLA, 'utf8');
      const res = await startTask({
        workspaceDir: workspace,
        repo: 'g360-cli',
        taskId: 'Q-901',
        env: {},
      });
      expect(res.exitCode).toBe(0);
      expect(res.displayId).toBe('Q-901');
      expect(res.warnings.some((w) => /alias/.test(w))).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Herdr (ADV-09): adaptador inyectado, nunca cambia el éxito local
// ---------------------------------------------------------------------------

describe('Herdr inyectable', () => {
  it('degradado (Herdr presente sin capacidad) agrega warning y conserva éxito local', async () => {
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: { HERDR_ENV: '1' },
      herdr: async () => ({ ok: false, degraded: true, reason: 'sin capacidad de tab' }),
    });
    expect(res.status).toBe('ok');
    expect(res.action).toBe('created');
    expect(res.herdr).toMatchObject({ attempted: true, ok: false, degraded: true });
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toMatch(/Herdr.*sin capacidad|degradado/i);
    expect(
      fs.existsSync(path.join(projectsDir, '.trees', 'g360-cli', 'feat', 'q-028c-1-task'))
    ).toBe(true);
  });

  it('si el adaptador lanza, se reporta como warning y el worktree queda creado', async () => {
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      herdr: async () => {
        throw new Error('pipe roto');
      },
    });
    expect(res.status).toBe('ok');
    expect(res.action).toBe('created');
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toMatch(/No se pudo abrir Herdr.*pipe roto/i);
  });

  it('sin adaptador inyectado y HERDR_ENV!=1 no se invoca Herdr', async () => {
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      env: {},
    });
    expect(res.herdr).toMatchObject({ attempted: false, skipped: true, state: 'skipped' });
    expect(res.warnings).toEqual([]);
  });

  it('adaptador ok reporta estado opened sin warnings', async () => {
    const res = await startTask({
      workspaceDir: workspace,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      herdr: async () => ({ ok: true, state: 'opened' }),
    });
    expect(res.status).toBe('ok');
    expect(res.herdr).toMatchObject({
      attempted: true,
      ok: true,
      state: 'opened',
      degraded: false,
      skipped: false,
    });
    expect(res.warnings).toEqual([]);
  });

  it('timeout de Herdr está acotado a <=3s', () => {
    expect(TASK_HERDR_TIMEOUT_MS).toBeLessThanOrEqual(3000);
  });

  it('defaultHerdrAdapter sin herdr en PATH => degraded con motivo (no lanza)', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const calls = [];
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async (cmd, args) => {
        calls.push(args.join(' '));
        return {
          code: 127,
          stdout: '',
          stderr: 'spawn herdr ENOENT',
          error: Object.assign(new Error('spawn herdr ENOENT'), { code: 'ENOENT' }),
        };
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/no disponible/i);
    // No intenta abrir si la disponibilidad falla.
    expect(calls).toEqual(['--version']);
  });

  it('defaultHerdrAdapter sin capacidad workspace create --cwd => degraded con motivo', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const calls = [];
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async (cmd, args) => {
        calls.push(args.join(' '));
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        return { code: 0, stdout: 'Usage: herdr workspace create [--label x]\n', stderr: '' };
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/capacidad/i);
    expect(calls.length).toBe(2);
  });

  it('defaultHerdrAdapter con herdr disponible y capaz => opened, probes <=3s y cwd explícito', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const calls = [];
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async (cmd, args, timeoutMs) => {
        calls.push({ cmd, args, timeoutMs });
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        if (args.includes('--help')) {
          return {
            code: 0,
            stdout: 'Usage: herdr workspace create --cwd <dir> --label <l>\n',
            stderr: '',
          };
        }
        return { code: 0, stdout: 'ok\n', stderr: '' };
      },
    });
    expect(res).toEqual({ ok: true, state: 'opened', degraded: false, reason: null });
    expect(calls.map((c) => c.args)).toEqual([
      ['--version'],
      ['workspace', 'create', '--help'],
      ['workspace', 'create', '--cwd', ctx.worktreeDir, '--label', 'g360/g360-cli'],
    ]);
    for (const call of calls) {
      expect(call.cmd).toBe('herdr');
      expect(call.timeoutMs).toBeLessThanOrEqual(TASK_HERDR_TIMEOUT_MS);
      expect(call.timeoutMs).toBeGreaterThan(0);
    }
  });

  it('defaultHerdrAdapter probe con timeout => degraded con motivo de timeout', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async (cmd, args) => {
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        return { code: 124, stdout: '', stderr: 'timeout de 1000ms', timedOut: true };
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/timeout/i);
  });

  it('defaultHerdrAdapter timeoutMs > 3000 => clamp: cada runChild recibe <=3000', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const calls = [];
    const res = await defaultHerdrAdapter(ctx, {
      timeoutMs: 99999, // override muy alto que debe clamp-sear a <=3000
      runChild: async (cmd, args, timeoutMs) => {
        calls.push({ args, timeoutMs });
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        if (args.includes('--help')) {
          return {
            code: 0,
            stdout: 'Usage: herdr workspace create --cwd <dir> --label <l>\n',
            stderr: '',
          };
        }
        return { code: 0, stdout: 'ok\n', stderr: '' };
      },
    });
    expect(res).toEqual({ ok: true, state: 'opened', degraded: false, reason: null });
    for (const call of calls) {
      expect(call.timeoutMs).toBeGreaterThan(0);
      expect(call.timeoutMs).toBeLessThanOrEqual(TASK_HERDR_TIMEOUT_MS);
    }
  });

  it('defaultHerdrAdapter deadline agotado => degraded con motivo de timeout', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    // timeoutMs muy chico (5ms) y el segundo paso tarda un delay real mayor:
    // se agota el presupuesto antes de terminar y el flujo devuelve degraded.
    const res = await defaultHerdrAdapter(ctx, {
      timeoutMs: 5,
      runChild: async (cmd, args) => {
        // Simula un proceso que tarda más que el presupuesto total.
        await new Promise((r) => setTimeout(r, 30));
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        return { code: 0, stdout: 'ok\n', stderr: '' };
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/timeout de sondeo Herdr/i);
  });

  it('defaultHerdrAdapter workspace create falla => degraded "No se pudo abrir Herdr"', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async (cmd, args) => {
        if (args[0] === '--version') return { code: 0, stdout: 'herdr 1.0.0\n', stderr: '' };
        if (args.includes('--help')) {
          return {
            code: 0,
            stdout: 'Usage: herdr workspace create --cwd <dir> --label <l>\n',
            stderr: '',
          };
        }
        return { code: 1, stdout: '', stderr: 'boom' };
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/No se pudo abrir Herdr/i);
  });

  it('defaultHerdrAdapter runChild rechaza => RESUELVE con degraded y reason del error', async () => {
    const ctx = {
      worktreeDir: path.join(tmp, 'wt'),
      repo: 'g360-cli',
      taskId: 'q-028c-1',
      branch: 'feat/q-028c-1-task',
    };
    const res = await defaultHerdrAdapter(ctx, {
      runChild: async () => {
        throw new Error('sin acceso');
      },
    });
    expect(res).toMatchObject({ ok: false, state: 'degraded', degraded: true });
    expect(res.reason).toMatch(/sin acceso/i);
  });
});

// ---------------------------------------------------------------------------
// runGit inyectable (CI sin git) (ADV-10)
// ---------------------------------------------------------------------------

describe('runGit inyectable sin binario git', () => {
  it('crea worktree/metadatos y actualiza COLA usando un runner falso', async () => {
    const fakeRoot = path.join(tmp, 'sin-git');
    const fakeProjects = path.join(fakeRoot, 'projects');
    const fakeTrees = path.join(fakeProjects, '.trees');
    fs.ensureDirSync(fakeTrees);
    fs.writeJsonSync(path.join(fakeRoot, 'workspace.json'), {
      version: 1,
      name: 'fake-workspace',
      remote: '',
    });
    fs.writeFileSync(path.join(fakeProjects, 'COLA.md'), FIXTURE_COLA, 'utf8');
    const fakeRepo = path.join(fakeProjects, 'g360-cli');
    fs.ensureDirSync(path.join(fakeRepo, '.git'));
    const fakeWt = path.join(fakeTrees, 'g360-cli', 'feat', 'q-028c-1-task');
    const fakeSha = 'a'.repeat(40);
    const calls = [];

    const fakeGit = async (args) => {
      calls.push(args.join(' '));
      if (args.includes('--show-toplevel')) {
        return { code: 0, stdout: fakeRepo + '\n', stderr: '' };
      }
      if (args.includes('HEAD') && args.includes('rev-parse')) {
        return { code: 0, stdout: fakeSha + '\n', stderr: '' };
      }
      if (args.includes('check-ref-format')) {
        return { code: 0, stdout: args[args.length - 1] + '\n', stderr: '' };
      }
      if (args.includes('worktree') && args.includes('list')) {
        const mainPath = fakeRepo.replace(/\\/g, '/');
        return {
          code: 0,
          stdout: `worktree ${mainPath}\nHEAD ${fakeSha}\nbranch refs/heads/main\n\n`,
          stderr: '',
        };
      }
      if (args.includes('worktree') && args.includes('add')) {
        fs.ensureDirSync(fakeWt);
        fs.writeFileSync(path.join(fakeWt, '.git'), 'gitdir: fake\n', 'utf8');
        return { code: 0, stdout: '', stderr: '' };
      }
      if (args.includes('--verify')) {
        return { code: 1, stdout: '', stderr: '' };
      }
      return { code: 1, stdout: '', stderr: `inesperado: ${args.join(' ')}` };
    };

    const res = await startTask({
      workspaceDir: fakeRoot,
      repo: 'g360-cli',
      taskId: 'Q-028c-1',
      runGit: fakeGit,
      env: {},
    });
    expect(res.action).toBe('created');
    expect(res.exitCode).toBe(0);
    expect(normPath(res.worktreeDir)).toBe(normPath(fakeWt));
    expect(fs.existsSync(path.join(fakeWt, '.git'))).toBe(true);
    expect(
      fs.existsSync(path.join(fakeTrees, 'g360-cli', '.tasks', 'q-028c-1.json'))
    ).toBe(true);
    expect(fs.readFileSync(path.join(fakeProjects, 'COLA.md'), 'utf8')).toMatch(
      /\| en curso \|/
    );
    // Todas las llamadas git usaron -C con ruta absoluta (ADV-03).
    for (const call of calls) {
      expect(call).toContain(`-C ${fakeRepo}`);
    }
  });
});

// ---------------------------------------------------------------------------
// task status (read-only) y CLI end-to-end
// ---------------------------------------------------------------------------

describe('task status', () => {
  it('status con 0 worktrees reporta listas vacías y exitCode 0', async () => {
    const res = await statusTask({ workspaceDir: workspace });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    expect(res.worktrees).toEqual([]);
    expect(res.entries).toEqual([]);
    expect(res.tasks).toEqual([]);
    expect(res.colaEnCurso).toEqual([]);
    expect(res.discrepancies).toEqual([]);
    expect(res.summary).toMatchObject({ worktrees: 0, entries: 0, tasks: 0, discrepancies: 0 });
  });

  it('rechaza row.repos inválidos (traversal, absoluta, reservado, mayúsculas) antes de path.join/git', async () => {
    for (const badRepo of ['../evil', '/abs', 'CON', 'G360-CLI']) {
      const poisoned = FIXTURE_COLA.replace(
        '| Q-005 |',
        `| Q-EVIL | ${badRepo} | core | maliciosa | src | - | - | - | en curso |\n| Q-005 |`
      );
      fs.writeFileSync(colaPath, poisoned, 'utf8');
      await expect(statusTask({ workspaceDir: workspace })).rejects.toThrow(
        /repo inválido|no permitido|reservado/i
      );
    }
  });

  it('rechaza IDs duplicados en COLA con TaskError (no reporta)', async () => {
    const dup = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-004 | g360-cli | tests | duplicada | src | - | - | - | pendiente |\n| Q-005 |'
    );
    fs.writeFileSync(colaPath, dup, 'utf8');
    await expect(statusTask({ workspaceDir: workspace })).rejects.toThrow(/duplicado/i);
  });

  it('muestra worktrees, tareas y COLA en curso sin modificar nada', async () => {
    await startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-028c-1', env: {} });
    const metaRaw = fs.readFileSync(metaPath, 'utf8');
    const colaRaw = fs.readFileSync(colaPath, 'utf8');
    const wtRaw = gitSync(['worktree', 'list', '--porcelain'], repoDir);

    const res = await statusTask({ workspaceDir: workspace });
    expect(res.status).toBe('ok');
    expect(res.exitCode).toBe(0);
    expect(res.discrepancies).toEqual([]);
    expect(res.worktrees.length).toBe(1);
    expect(res.worktrees[0].branch).toBe('feat/q-028c-1-task');
    expect(res.worktrees[0].metadataId).toBe('q-028c-1');
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]).toMatchObject({
      repo: 'g360-cli',
      branch: 'feat/q-028c-1-task',
      path: res.worktrees[0].path,
      taskId: 'q-028c-1',
      colaEstado: 'en curso',
    });
    expect(res.summary.entries).toBe(1);
    expect(res.tasks.length).toBe(1);
    expect(res.tasks[0]).toMatchObject({ taskId: 'q-028c-1', colaState: 'en curso' });
    expect(res.colaEnCurso.length).toBe(1);
    expect(res.colaEnCurso[0].hasMetadata).toBe(true);

    expect(fs.readFileSync(metaPath, 'utf8')).toBe(metaRaw);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaRaw);
    expect(gitSync(['worktree', 'list', '--porcelain'], repoDir)).toBe(wtRaw);
  });

  it('reporta discrepancia si COLA y metadatos difieren, sin modificar archivos', async () => {
    await startTask({ workspaceDir: workspace, repo: 'g360-cli', taskId: 'Q-028c-1', env: {} });
    const cola = fs.readFileSync(colaPath, 'utf8');
    const broken = cola
      .split('\n')
      .map((line) =>
        line.startsWith('| Q-028c-1 ') ? line.replace(/\| en curso \|$/, '| pendiente |') : line
      )
      .join('\n');
    expect(broken).not.toBe(cola);
    fs.writeFileSync(colaPath, broken, 'utf8');
    const metaRaw = fs.readFileSync(metaPath, 'utf8');

    const res = await statusTask({ workspaceDir: workspace });
    expect(res.discrepancies.length).toBeGreaterThan(0);
    expect(
      res.discrepancies.some((d) => /COLA estado "pendiente"/.test(d.message))
    ).toBe(true);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(broken);
    expect(fs.readFileSync(metaPath, 'utf8')).toBe(metaRaw);
  });

  it('reporta COLA en curso sin metadatos asociados', async () => {
    const busy = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-777 | g360-api, g360-cli | core | huerfana | src | - | - | - | en curso |\n| Q-005 |'
    );
    fs.writeFileSync(colaPath, busy, 'utf8');
    const res = await statusTask({ workspaceDir: workspace });
    expect(res.colaEnCurso.some((r) => r.taskId === 'Q-777' && r.hasMetadata === false)).toBe(
      true
    );
    expect(res.discrepancies.some((d) => /COLA está en curso/.test(d.message))).toBe(true);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(busy);
  });
});

describe('CLI task start/status (spawn real)', () => {
  it('start/status exit 0, idempotente y status no modifica archivos', async () => {
    const start = await runCli(['task', 'start', 'g360-cli', 'Q-028c-1', '--dir', workspace]);
    expect(start.code).toBe(0);
    expect(start.out).toMatch(/Tarea en curso creada/i);
    expect(fs.existsSync(metaPath)).toBe(true);

    const metaRaw = fs.readFileSync(metaPath, 'utf8');
    const colaRaw = fs.readFileSync(colaPath, 'utf8');
    const wtRaw = gitSync(['worktree', 'list', '--porcelain'], repoDir);

    const status = await runCli(['task', 'status', '--dir', workspace]);
    expect(status.code).toBe(0);
    expect(status.out).toContain('feat/q-028c-1-task');
    expect(status.out).toContain('Q-028c-1');
    expect(status.out).toMatch(/Sin discrepancias/);
    expect(fs.readFileSync(metaPath, 'utf8')).toBe(metaRaw);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaRaw);
    expect(gitSync(['worktree', 'list', '--porcelain'], repoDir)).toBe(wtRaw);

    const again = await runCli(['task', 'start', 'g360-cli', 'Q-028c-1', '--dir', workspace]);
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/idempotente|ya estaba iniciada/i);
    expect(gitSync(['worktree', 'list', '--porcelain'], repoDir)).toBe(wtRaw);
    expect(fs.readFileSync(metaPath, 'utf8')).toBe(metaRaw);
    expect(fs.readFileSync(colaPath, 'utf8')).toBe(colaRaw);
  });

  it('códigos de salida 2 en errores de uso y validación', async () => {
    const missingArgs = await runCli(['task', 'start']);
    expect(missingArgs.code).toBe(2);

    const badOpt = await runCli(['task', 'start', 'g360-cli', 'Q-1', '--bogus']);
    expect(badOpt.code).toBe(2);

    const badStatusOpt = await runCli(['task', 'status', '--bogus']);
    expect(badStatusOpt.code).toBe(2);

    const missingRepo = await runCli(['task', 'start', 'no-existe', 'Q-1', '--dir', workspace]);
    expect(missingRepo.code).toBe(2);
    expect(missingRepo.err).toMatch(/g360 workspace bootstrap/);

    const dup = FIXTURE_COLA.replace(
      '| Q-005 |',
      '| Q-004 | g360-cli | tests | duplicada | src | - | - | - | pendiente |\n| Q-005 |'
    );
    fs.writeFileSync(colaPath, dup, 'utf8');
    const dupStatus = await runCli(['task', 'status', '--dir', workspace]);
    expect(dupStatus.code).toBe(2);
    expect(dupStatus.err).toMatch(/duplicado/i);
    fs.writeFileSync(colaPath, FIXTURE_COLA, 'utf8');

    const orphan = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-task-orphan-cli-'));
    try {
      fs.ensureDirSync(path.join(orphan, 'projects', '.trees'));
      fs.writeFileSync(path.join(orphan, 'projects', 'COLA.md'), FIXTURE_COLA, 'utf8');
      const noManifest = await runCli(['task', 'status', '--dir', orphan]);
      expect(noManifest.code).toBe(2);
      expect(noManifest.err).toMatch(/workspace\.json/i);
    } finally {
      await fs.remove(orphan);
    }
  });

  it('identidad distinta (misma tarea, otra rama) => exit 2 sin duplicar worktree', async () => {
    const first = await runCli(['task', 'start', 'g360-cli', 'Q-028c-1', '--dir', workspace]);
    expect(first.code).toBe(0);
    const again = await runCli([
      'task',
      'start',
      'g360-cli',
      'Q-028c-1',
      '--branch',
      'otra/rama',
      '--dir',
      workspace,
    ]);
    expect(again.code).toBe(2);
    expect(again.err).toMatch(/ya fue iniciada con rama/i);
    const wtList = parseWorktreeListPorcelain(
      gitSync(['worktree', 'list', '--porcelain'], repoDir)
    );
    expect(wtList.filter((w) => w.branch === 'feat/q-028c-1-task').length).toBe(1);
    expect(wtList.some((w) => w.branch === 'otra/rama')).toBe(false);
  });

  it('status con 0 worktrees sale 0 y muestra "(ninguno)"', async () => {
    const status = await runCli(['task', 'status', '--dir', workspace]);
    expect(status.code).toBe(0);
    expect(status.out).toContain('(ninguno)');
  });
});
