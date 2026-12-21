/**
 * @file src/lib/synccheck/discovery.test.js
 * @description Tests de discovery de targets y repos para `g360 sync-check`.
 * Repos git reales en fs.mkdtemp (sin red).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  resolveRepoTarget,
  resolveProjectsDir,
  discoverRepos,
  ERROR,
} from './discovery.js';

const tmpDirs = [];
let prevCeiling;

function initRepo(dir, branch = 'main') {
  fs.mkdirpSync(dir);
  execFileSync('git', ['init', '-b', branch], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['commit', '--allow-empty', '-m', 'initial'], { cwd: dir, stdio: 'pipe' });
}

describe('discovery', () => {
  beforeEach(() => {
    tmpDirs.length = 0;
    prevCeiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = os.tmpdir();
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
    if (prevCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = prevCeiling;
  });

  function tmp() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-disc-test-'));
    tmpDirs.push(d);
    return d;
  }

  describe('resolveRepoTarget', () => {
    it('devuelve la raíz del repo git válido', () => {
      const d = tmp();
      initRepo(d);
      const res = resolveRepoTarget(d);
      expect(res.error).toBeUndefined();
      expect(path.resolve(res.root)).toBe(path.resolve(d));
    });

    it('REPO_NO_VALIDO si no es repo git', () => {
      const d = tmp(); // sin init
      const res = resolveRepoTarget(d);
      expect(res.error).toEqual({ codigo: ERROR.REPO_NO_VALIDO, mensaje: expect.stringContaining(d) });
    });
  });

  describe('resolveProjectsDir', () => {
    it('usa --dir si basename es projects', () => {
      const d = tmp();
      const projects = path.join(d, 'projects');
      fs.mkdirpSync(projects);
      const res = resolveProjectsDir(projects);
      expect(res.error).toBeUndefined();
      expect(res.projects).toBe(projects);
    });

    it('asciende hasta encontrar projects', () => {
      const d = tmp();
      const projects = path.join(d, 'projects');
      fs.mkdirpSync(projects);
      const hijo = path.join(d, 'sub', 'profundo');
      fs.mkdirpSync(hijo);
      const res = resolveProjectsDir(hijo);
      expect(res.error).toBeUndefined();
      expect(res.projects).toBe(projects);
    });

    it('PROJECTS_NO_ENCONTRADO si no hay projects', () => {
      const d = tmp();
      const res = resolveProjectsDir(d);
      expect(res.error).toEqual({ codigo: ERROR.PROJECTS_NO_ENCONTRADO, mensaje: expect.any(String) });
    });
  });

  describe('discoverRepos', () => {
    it('descubre hijos inmediatos de projects con .git (dir y file), excluye .trees y ocultos/no-repos', () => {
      const d = tmp();
      const projects = path.join(d, 'projects');
      fs.mkdirpSync(projects);

      const repoA = path.join(projects, 'repo-a');
      initRepo(repoA);

      const repoB = path.join(projects, 'repo-b');
      execFileSync('git', ['worktree', 'add', repoB, '-b', 'rama-b'], { cwd: repoA, stdio: 'pipe' });

      const trees = path.join(projects, '.trees');
      initRepo(trees);

      const oculto = path.join(projects, '.oculto');
      initRepo(oculto);

      const noRepo = path.join(projects, 'no-repo');
      fs.mkdirpSync(noRepo);

      const res = discoverRepos(projects);
      expect(res.error).toBeUndefined();
      expect(res.repos.map((r) => path.basename(r))).toEqual(['repo-a', 'repo-b']);
    });

    it('SIN_REPOS si no hay repos válidos', () => {
      const d = tmp();
      const projects = path.join(d, 'projects');
      fs.mkdirpSync(projects);
      fs.mkdirpSync(path.join(projects, 'solo-carpeta'));
      const res = discoverRepos(projects);
      expect(res.error).toEqual({ codigo: ERROR.SIN_REPOS, mensaje: expect.any(String) });
    });

    it('valida que rev-parse --show-toplevel coincida con el hijo', () => {
      const d = tmp();
      const projects = path.join(d, 'projects');
      fs.mkdirpSync(projects);
      const repoA = path.join(projects, 'repo-a');
      initRepo(repoA);

      const repoB = path.join(projects, 'repo-b');
      fs.mkdirpSync(repoB);
      fs.writeFileSync(path.join(repoB, '.git'), 'gitdir: ../../.git');
      // repo-b no es repo válido (toplevel != hijo), se excluye

      const res = discoverRepos(projects);
      expect(res.repos.map((r) => path.basename(r))).toEqual(['repo-a']);
    });
  });
});
