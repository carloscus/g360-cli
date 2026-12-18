/**
 * @file src/lib/apipush/plan.test.js
 * @description Tests de buildPlan con repo git real en fs.mkdtemp (sin gh, sin red).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { buildPlan } from './plan.js';

const tmpDirs = [];
let cwd;

function git(args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).toString('utf8').trim();
}
function commit(message) {
  execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd, stdio: 'pipe' });
}
async function setupRepo(branchName = 'feature/x') {
  execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@test.com'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['remote', 'add', 'origin', `https://github.com/owner/repo.git`], { cwd, stdio: 'pipe' });
  commit('initial');
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', '-b', branchName], { cwd, stdio: 'pipe' });
    commit('commit A');
    commit('commit B');
  }
  execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
  const mainSha = git(['rev-parse', 'main']);
  let featSha = mainSha;
  if (branchName && branchName !== 'main') {
    featSha = git(['rev-parse', branchName]);
  }
  execFileSync('git', ['update-ref', `refs/remotes/origin/main`, mainSha], { cwd, stdio: 'pipe' });
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['update-ref', `refs/remotes/origin/${branchName}`, featSha], { cwd, stdio: 'pipe' });
  }
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', branchName], { cwd, stdio: 'pipe' });
  }
  return { mainSha, featSha };
}

describe('buildPlan', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-plan-test-'));
    tmpDirs.push(cwd);
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  it('construye plan válido para rama feature con 2 commits sobre main', () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const plan = buildPlan({ cwd, repo: 'owner/repo', base: 'main', noVerify: true });
    expect(plan.empty).toBe(false);
    expect(plan.branchName).toBe('feature/x');
    expect(plan.base).toBe('main');
    expect(plan.baseSha).toBe(mainSha);
    expect(plan.commits.length).toBe(2);
    expect(plan.dryRun).toBe(true);
  });

  it('bloquea si la rama es main', () => {
    setupRepo('main');
    expect(() => buildPlan({ cwd, repo: 'owner/repo', base: 'main', noVerify: true })).toThrow(/publicar la rama "main"/);
  });

  it('bloquea si el árbol está sucio', () => {
    setupRepo();
    fs.writeFileSync(path.join(cwd, 'untracked.txt'), 'x');
    expect(() => buildPlan({ cwd, repo: 'owner/repo', base: 'main', noVerify: true })).toThrow(/no limpio/);
  });

  it('bloquea si origin/main no existe', () => {
    setupRepo();
    execFileSync('git', ['update-ref', '-d', 'refs/remotes/origin/main'], { cwd, stdio: 'pipe' });
    expect(() => buildPlan({ cwd, repo: 'owner/repo', base: 'main', noVerify: true })).toThrow(/No existe refs\/remotes\/origin\/main/);
  });

  it('bloquea si falta --verify y --no-verify', () => {
    setupRepo();
    expect(() => buildPlan({ cwd, repo: 'owner/repo', base: 'main' })).toThrow(/Falta --verify/);
  });

  it('acepta --no-verify explícito', () => {
    setupRepo();
    const plan = buildPlan({ cwd, repo: 'owner/repo', base: 'main', noVerify: true });
    expect(plan.verifyCmd).toBeNull();
  });

  it('acepta --verify explícito', () => {
    setupRepo();
    const plan = buildPlan({ cwd, repo: 'owner/repo', base: 'main', verify: 'npm test' });
    expect(plan.verifyCmd).toBe('npm test');
  });

  it('default base = main y rama = rama actual', () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const plan = buildPlan({ cwd, repo: 'owner/repo', noVerify: true });
    expect(plan.base).toBe('main');
    expect(plan.baseSha).toBe(mainSha);
  });
});