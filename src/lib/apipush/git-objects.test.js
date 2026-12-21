/**
 * @file src/lib/apipush/git-objects.test.js
 * @description Tests de git-objects con repo git real en fs.mkdtemp.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  objectExists, isAncestor, revParse, treeOf, parseCommit, updateRef,
  diffNameStatus, treeEntry,
} from './git-objects.js';

let cwd;
const tmpDirs = [];

function git(args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).toString('utf8').trim();
}
function commit(message) {
  execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd, stdio: 'pipe' });
}

describe('git-objects', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-gitobj-test-'));
    tmpDirs.push(cwd);
    execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
    commit('initial');
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  it('revParse devuelve el SHA de HEAD', () => {
    const head = git(['rev-parse', 'HEAD']);
    expect(revParse(cwd, 'HEAD')).toBe(head);
  });

  it('treeOf devuelve el tree de HEAD', () => {
    const tree = git(['rev-parse', 'HEAD^{tree}']);
    expect(treeOf(cwd, 'HEAD')).toBe(tree);
  });

  it('objectExists true para commit existente, false para inexistente', () => {
    const head = git(['rev-parse', 'HEAD']);
    expect(objectExists(cwd, head)).toBe(true);
    expect(objectExists(cwd, '0000000000000000000000000000000000000000')).toBe(false);
  });

  it('isAncestor true si main es ancestro de HEAD', () => {
    const main = git(['rev-parse', 'main']);
    expect(isAncestor(cwd, main, 'HEAD')).toBe(true);
  });

  it('parseCommit extrae tree, padres, mensaje y metadata', () => {
    execFileSync('git', ['checkout', '-b', 'feature'], { cwd, stdio: 'pipe' });
    commit('commit en feature');
    const head = git(['rev-parse', 'HEAD']);
    const info = parseCommit(cwd, head);
    expect(info.sha).toBe(head);
    expect(info.parents.length).toBe(1);
    expect(info.message.trim()).toBe('commit en feature');
    expect(info.tree).toBe(treeOf(cwd, head));
    expect(info.author.name).toBe('T');
    expect(info.committer.name).toBe('T');
  });

  it('diffNameStatus lista cambios entre dos commits', () => {
    execFileSync('git', ['checkout', '-b', 'feature2'], { cwd, stdio: 'pipe' });
    fs.writeFileSync(path.join(cwd, 'nuevo.txt'), 'hola');
    execFileSync('git', ['add', 'nuevo.txt'], { cwd, stdio: 'pipe' });
    commit('agrega nuevo.txt');
    const parent = git(['rev-parse', 'HEAD~1']);
    const head = git(['rev-parse', 'HEAD']);
    const changes = diffNameStatus(cwd, parent, head);
    expect(changes.some((c) => c.path === 'nuevo.txt' && c.code === 'A')).toBe(true);
  });

  it('treeEntry devuelve mode/type/sha de un path', () => {
    fs.writeFileSync(path.join(cwd, 'nuevo.txt'), 'hola');
    execFileSync('git', ['add', 'nuevo.txt'], { cwd, stdio: 'pipe' });
    commit('agrega nuevo.txt');
    const head = git(['rev-parse', 'HEAD']);
    const e = treeEntry(cwd, head, 'nuevo.txt');
    expect(e.path).toBe('nuevo.txt');
    expect(e.mode).toBe('100644');
    expect(e.type).toBe('blob');
    expect(e.sha.length).toBe(40);
  });

  // --- Q-023b2 D5: guard de namespace en updateRef ---
  it('updateRef rechaza refs/heads/* (no mueve el ref)', () => {
    const head = git(['rev-parse', 'HEAD']);
    const otro = '0000000000000000000000000000000000000001';
    expect(() => updateRef(cwd, 'refs/heads/main', otro)).toThrow(/updateRef solo permite refs\/remotes\/\*/);
    // El ref no debió moverse.
    expect(revParse(cwd, 'refs/heads/main')).toBe(head);
  });

  it('updateRef acepta refs/remotes/origin/* y actualiza el ref', () => {
    const shaA = git(['rev-parse', 'HEAD']);
    // Crear el ref remoto apuntando a shaA (objeto existente).
    execFileSync('git', ['update-ref', 'refs/remotes/origin/x', shaA], { cwd, stdio: 'pipe' });
    expect(revParse(cwd, 'refs/remotes/origin/x')).toBe(shaA);

    // Crear un commit nuevo (shaB existente) y mover el ref remoto a él.
    commit('otro commit');
    const shaB = git(['rev-parse', 'HEAD']);
    expect(shaB).not.toBe(shaA);
    updateRef(cwd, 'refs/remotes/origin/x', shaB);
    expect(revParse(cwd, 'refs/remotes/origin/x')).toBe(shaB);
  });
});
