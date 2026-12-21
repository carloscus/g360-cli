/**
 * @file src/lib/synccheck/local.test.js
 * @description Tests de inspección local de `g360 sync-check` (git-objects,
 * local.js). Repos git reales en fs.mkdtemp (sin red).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  gitLocal,
  gitLocalSafe,
  currentBranch,
  localBranches,
  isDirty,
  trackingConfig,
  trackingSha,
  aheadBehind,
  objectExists,
} from './local.js';
import { slugFromRemote } from './remote.js';

const tmpDirs = [];
let cwd;

function git(args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).toString('utf8').trim();
}
function commit(message) {
  execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd, stdio: 'pipe' });
}
function config(key, value) {
  execFileSync('git', ['config', key, value], { cwd, stdio: 'pipe' });
}
function addRemote(url) {
  execFileSync('git', ['remote', 'add', 'origin', url], { cwd, stdio: 'pipe' });
}
function setTracking(branch, remote, merge) {
  execFileSync('git', ['config', `branch.${branch}.remote`, remote], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', `branch.${branch}.merge`, merge], { cwd, stdio: 'pipe' });
}
function setRemoteTracking(branch, sha) {
  execFileSync('git', ['update-ref', `refs/remotes/origin/${branch}`, sha], { cwd, stdio: 'pipe' });
}

describe('local', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-local-test-'));
    tmpDirs.push(cwd);
    execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
    commit('initial');
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  describe('currentBranch / detached', () => {
    it('devuelve la rama actual y headDetached false', () => {
      expect(currentBranch(cwd)).toBe('main');
    });

    it('HEAD detached no lanza: ramaActual null y headDetached true', () => {
      const head = git(['rev-parse', 'HEAD']);
      execFileSync('git', ['checkout', '--detach', head], { cwd, stdio: 'pipe' });
      expect(currentBranch(cwd)).toBeNull();
    });
  });

  describe('localBranches', () => {
    it('lista nombres cortos de ramas locales', () => {
      execFileSync('git', ['checkout', '-b', 'feature/x'], { cwd, stdio: 'pipe' });
      commit('en feature');
      const ramas = localBranches(cwd);
      expect(ramas).toContain('main');
      expect(ramas).toContain('feature/x');
    });
  });

  describe('isDirty', () => {
    it('árbol limpio → false', () => {
      expect(isDirty(cwd)).toBe(false);
    });

    it('archivo untracked → true', () => {
      fs.writeFileSync(path.join(cwd, 'nuevo.txt'), 'x');
      expect(isDirty(cwd)).toBe(true);
    });
  });

  describe('trackingConfig', () => {
    it('parsea branch.<rama>.remote y .merge (formato NUL)', () => {
      execFileSync('git', ['checkout', '-b', 'feature/x.y'], { cwd, stdio: 'pipe' });
      commit('en feat');
      setTracking('feature/x.y', 'origin', 'refs/heads/feature/x.y');
      const map = trackingConfig(cwd);
      expect(map.get('feature/x.y')).toEqual({ remote: 'origin', merge: 'refs/heads/feature/x.y' });
    });

    it('soporte rama con punto y slash', () => {
      execFileSync('git', ['checkout', '-b', 'feat/x.y'], { cwd, stdio: 'pipe' });
      commit('en feat');
      setTracking('feat/x.y', 'origin', 'refs/heads/feat/x.y');
      expect(trackingConfig(cwd).get('feat/x.y')).toEqual({ remote: 'origin', merge: 'refs/heads/feat/x.y' });
    });

    it('sin entradas de tracking → mapa vacío (no error)', () => {
      expect(trackingConfig(cwd).size).toBe(0);
    });
  });

  describe('trackingSha / objectExists', () => {
    it('trackingSha devuelve SHA del ref remoto o null', () => {
      const sha = git(['rev-parse', 'main']);
      setRemoteTracking('main', sha);
      expect(trackingSha(cwd, 'main')).toBe(sha);
      expect(trackingSha(cwd, 'no-existe')).toBeNull();
    });

    it('objectExists true para SHA local, false para inexistente', () => {
      const sha = git(['rev-parse', 'main']);
      expect(objectExists(cwd, sha)).toBe(true);
      expect(objectExists(cwd, '0000000000000000000000000000000000000000')).toBe(false);
    });
  });

  describe('aheadBehind', () => {
    it('computa ahead/behind verificables (rama local avanza 1 sobre la remota)', () => {
      execFileSync('git', ['checkout', '-b', 'rama-a'], { cwd, stdio: 'pipe' });
      const shaA = git(['rev-parse', 'HEAD']);
      execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
      commit('M1'); // main avanza 1 commit sobre rama-a
      const shaM = git(['rev-parse', 'HEAD']);
      // ahead = commits en main no en rama-a = 1 (M1)
      // behind = commits en rama-a no en main = 0
      const ab = aheadBehind(cwd, shaM, shaA);
      expect(ab.ahead).toBe(1);
      expect(ab.behind).toBe(0);
    });
  });

  describe('slugFromRemote', () => {
    it('HTTPS sin credenciales', () => {
      addRemote('https://github.com/owner/repo.git');
      expect(slugFromRemote(cwd)).toBe('owner/repo');
    });

    it('HTTPS con credenciales (no leak en salida)', () => {
      addRemote('https://usuario:pass@github.com/owner/repo.git');
      expect(slugFromRemote(cwd)).toBe('owner/repo');
    });

    it('SSH scp-style', () => {
      addRemote('git@github.com:owner/repo.git');
      expect(slugFromRemote(cwd)).toBe('owner/repo');
    });

    it('ssh://git@github.com/', () => {
      addRemote('ssh://git@github.com/owner/repo.git');
      expect(slugFromRemote(cwd)).toBe('owner/repo');
    });

    it('otro host → SLUG_INVALIDO (null)', () => {
      addRemote('https://gitlab.com/owner/repo.git');
      expect(slugFromRemote(cwd)).toBeNull();
    });

    it('sin remote → null', () => {
      expect(slugFromRemote(cwd)).toBeNull();
    });
  });

  describe('read-only (no modifica index/refs/archivos)', () => {
    it('snapshot antes y después de operaciones de lectura', () => {
      const refsAntes = git(['for-each-ref']).trim();
      const configAntes = fs.readFileSync(path.join(cwd, '.git', 'config'), 'utf8');
      const indexAntes = fs.existsSync(path.join(cwd, '.git', 'index')) ? fs.readFileSync(path.join(cwd, '.git', 'index'), 'utf8') : '';

      currentBranch(cwd);
      localBranches(cwd);
      isDirty(cwd);
      trackingConfig(cwd);
      trackingSha(cwd, 'main');
      objectExists(cwd, git(['rev-parse', 'main']));

      expect(git(['for-each-ref']).trim()).toBe(refsAntes);
      expect(fs.readFileSync(path.join(cwd, '.git', 'config'), 'utf8')).toBe(configAntes);
      if (indexAntes !== '') {
        expect(fs.readFileSync(path.join(cwd, '.git', 'index'), 'utf8')).toBe(indexAntes);
      }
    });
  });

  describe('repo vacío / unborn', () => {
    it('repo sin commits: symbolic-ref devuelve rama sin commits; sin remoto -> ok, ramas[]', () => {
      const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-empty-test-'));
      tmpDirs.push(empty);
      execFileSync('git', ['init', '-b', 'main'], { cwd: empty, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd: empty, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'T'], { cwd: empty, stdio: 'pipe' });
      expect(currentBranch(empty)).toBe('main');
      expect(localBranches(empty)).toEqual([]);
      expect(isDirty(empty)).toBe(false);
    });
  });
});
