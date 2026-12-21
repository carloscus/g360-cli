/**
 * @file src/commands/push-api-merge.test.js
 * @description Tests de integración de `--merge` (Q-024b): merge server-side
 * del PR tras publicar y verificar la rama. `gh` fake (DI), sin red.
 * Repo git real en fs.mkdtemp. Cubre: merge/squash/rebase, verify-merged-main,
 * tracking best-effort local, dry-run, fallo 405, fallo en tracking.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const ghMock = { ghUser: vi.fn(), ghApi: vi.fn() };
vi.mock('../lib/apipush/gh-shell.js', () => ({
  ghApi: (...args) => ghMock.ghApi(...args),
  ghUser: (...args) => ghMock.ghUser(...args),
  redactToken: (t) => t,
}));

// Mock de publish.js: mantener publish/verifyRemoteRef/etc. reales, pero
// `updateMainTrackingRef` es un vi.fn (llama al real por defecto) para poder
// forzar fallo en el test de tracking.
vi.mock('../lib/apipush/publish.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    updateMainTrackingRef: vi.fn((plan, sha) => actual.updateMainTrackingRef(plan, sha)),
  };
});

import { pushApi } from './push-api.js';
import { updateMainTrackingRef } from '../lib/apipush/publish.js';

let cwd;
const tmpDirs = [];

function git(args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).toString('utf8').trim();
}
function commit(message) {
  execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd, stdio: 'pipe' });
}
async function setupRepo(branchName = 'feature/x') {
  execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd, stdio: 'pipe' });
  commit('initial');
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', '-b', branchName], { cwd, stdio: 'pipe' });
    commit('A');
    commit('B');
  }
  execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
  const mainSha = git(['rev-parse', 'main']);
  let featSha = mainSha;
  if (branchName && branchName !== 'main') {
    featSha = git(['rev-parse', branchName]);
    execFileSync('git', ['update-ref', `refs/remotes/origin/${branchName}`, featSha], { cwd, stdio: 'pipe' });
  }
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', mainSha], { cwd, stdio: 'pipe' });
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', branchName], { cwd, stdio: 'pipe' });
  }
  return { mainSha, featSha };
}

const calls = [];
function seq(...responses) {
  return { $seq: responses };
}
const callIndex = new Map();
function fakeGH(responses) {
  calls.length = 0;
  callIndex.clear();
  ghMock.ghApi.mockImplementation(async (endpoint, method, body) => {
    calls.push({ endpoint, method, body });
    const key = `${method} ${endpoint}`;
    let resp = responses[key];
    if (resp === undefined) throw new Error(`no fixture para ${key}`);
    if (resp instanceof Error) throw resp;
    if (resp && typeof resp === 'object' && !Array.isArray(resp) && Array.isArray(resp.$seq)) {
      const i = (callIndex.get(key) || 0);
      callIndex.set(key, i + 1);
      const q = resp.$seq;
      if (i >= q.length) throw new Error(`seq agotada para ${key}`);
      resp = q[i];
    } else if (typeof resp === 'function') {
      resp = resp(body);
    }
    return resp;
  });
  ghMock.ghUser.mockResolvedValue({ login: 'user' });
  return calls;
}

describe('push-api --merge (Q-024b)', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-merge-test-'));
    tmpDirs.push(cwd);
    vi.clearAllMocks();
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  it('--merge default crea PR, mergea y verifica main (PUT + GET main + tracking)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const mergeSha = head; // el SHA del merge existe localmente
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },   // reconcile
        { object: { sha: mainSha } },   // publish paso 1
        { object: { sha: mergeSha } },  // verifyMergedMain GET main
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 5, html_url: 'https://github.com/o/r/pull/5' },
      'PUT repos/o/r/pulls/5/merge': { merged: true, sha: mergeSha, message: 'Mergeado por merge' },
    });
    const auditFile = path.join(cwd, 'audit.jsonl');
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
    expect(code).toBe(0);
    // 1 solo PUT al endpoint de merge, sin force/bypass/commit_title/message.
    const put = calls.find((c) => c.method === 'PUT' && c.endpoint === 'repos/o/r/pulls/5/merge');
    expect(put).toBeDefined();
    expect(put.body).toEqual({ sha: head, merge_method: 'merge' });
    expect(put.body.force).toBeUndefined();
    expect(put.body.bypass).toBeUndefined();
    expect(put.body.commit_title).toBeUndefined();
    expect(put.body.message).toBeUndefined();
    // origin/main actualizado al merge SHA (head existe localmente).
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(mergeSha);
    const content = fs.readFileSync(auditFile, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    const audit = JSON.parse(lines[0]);
    expect(audit.merge).toEqual({ method: 'merge', pr: 5, sha: mergeSha });
    expect(audit.sha).toBe(head);
    expect(audit.outcome).toBe('published');
  });

  it('--merge squash envía merge_method: squash', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const mergeSha = head;
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },
        { object: { sha: mainSha } },
        { object: { sha: mergeSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 7, html_url: 'u' },
      'PUT repos/o/r/pulls/7/merge': { merged: true, sha: mergeSha, message: 'OK' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: 'squash', noVerify: true, reason: 'test' });
    expect(code).toBe(0);
    const put = calls.find((c) => c.method === 'PUT' && c.endpoint === 'repos/o/r/pulls/7/merge');
    expect(put.body.merge_method).toBe('squash');
  });

  it('--merge rebase envía merge_method: rebase', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const mergeSha = head;
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },
        { object: { sha: mainSha } },
        { object: { sha: mergeSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 8, html_url: 'u' },
      'PUT repos/o/r/pulls/8/merge': { merged: true, sha: mergeSha, message: 'OK' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: 'rebase', noVerify: true, reason: 'test' });
    expect(code).toBe(0);
    const put = calls.find((c) => c.method === 'PUT' && c.endpoint === 'repos/o/r/pulls/8/merge');
    expect(put.body.merge_method).toBe('rebase');
  });

  it('--merge squash con mergeSha inexistente local: advierte sin fetch, exit 0, tracking intacto', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const inexistenteSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },
        { object: { sha: mainSha } },
        { object: { sha: inexistenteSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 9, html_url: 'u' },
      'PUT repos/o/r/pulls/9/merge': { merged: true, sha: inexistenteSha, message: 'OK' },
    });
    const originMainBefore = git(['rev-parse', 'refs/remotes/origin/main']);
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: 'squash', noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
    // tracking intacto (no git fetch ni git push).
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMainBefore);
    const content = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
    const lines = content.split('\n').filter(Boolean);
    const audit = JSON.parse(lines[0]);
    expect(audit.merge).toEqual({ method: 'squash', pr: 9, sha: inexistenteSha });
    expect(audit.sha).toBe(head);
    expect(audit.outcome).toBe('published');
  });

  it('dry-run --merge squash no escribe (JSON merge:squash, sin PUT)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', json: true, merge: 'squash', noVerify: true, reason: 'test' });
      expect(code).toBe(0);
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      const planDoc = JSON.parse(stdout);
      expect(planDoc.merge).toBe('squash');
      expect(calls.find((c) => c.method === 'PUT')).toBeUndefined();
      expect(calls.find((c) => c.method === 'POST' && c.endpoint.includes('/pulls'))).toBeUndefined();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('dry-run sin merge emite JSON merge:null', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', json: true, noVerify: true, reason: 'test' });
      expect(code).toBe(0);
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      const planDoc = JSON.parse(stdout);
      expect(planDoc.merge).toBeNull();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('fallo 405 al mergear: outcome failed, audit.merge null, sha=head, exit 1', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const err405 = new Error('gh: Method Not Allowed (HTTP 405)');
    err405.exitCode = 405;
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },
        { object: { sha: mainSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 11, html_url: 'u' },
      'PUT repos/o/r/pulls/11/merge': err405,
    });
    const auditFile = path.join(cwd, 'audit.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: 'rebase', noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      // verifyMergedMain no se llama (no hay tercer GET heads/main).
      const getsMain = calls.filter((c) => c.method === 'GET' && c.endpoint === 'repos/o/r/git/ref/heads/main');
      expect(getsMain).toHaveLength(2); // reconcile + publish paso 1
      const content = fs.readFileSync(auditFile, 'utf8');
      const lines = content.split('\n').filter(Boolean);
      const audit = JSON.parse(lines[0]);
      expect(audit.merge).toBeNull();
      expect(audit.sha).toBe(head);
      expect(audit.outcome).toBe('failed');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('fallo en tracking (post-verificación): audit.merge poblado, outcome published, exit 0', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const mergeSha = head;
    // Forzar fallo en updateMainTrackingRef tras el merge verificado.
    const origImpl = updateMainTrackingRef.getMockImplementation();
    updateMainTrackingRef.mockImplementation(() => { throw new Error('no se pudo actualizar tracking'); });
    try {
      const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },
        { object: { sha: mainSha } },
        { object: { sha: mergeSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 13, html_url: 'u' },
      'PUT repos/o/r/pulls/13/merge': { merged: true, sha: mergeSha, message: 'OK' },
    });
    const auditFile = path.join(cwd, 'audit.jsonl');
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
    expect(code).toBe(0);
    const content = fs.readFileSync(auditFile, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    const audit = JSON.parse(lines[0]);
    expect(audit.merge).toEqual({ method: 'merge', pr: 13, sha: mergeSha });
    expect(audit.sha).toBe(head);
    expect(audit.outcome).toBe('published');
    expect(updateMainTrackingRef).toHaveBeenCalled();
    } finally {
      updateMainTrackingRef.mockImplementation(origImpl);
      expect(typeof updateMainTrackingRef.getMockImplementation()).toBe('function');
    }
  });

  it('--merge con rango vacío: exit 0, sin escrituras, avisa merge omitido', async () => {
    setupRepo(); // feature/x con 2 commits sobre main
    // Vaciar el rango: feature/x apunta ahora a main (sin commits pendientes).
    execFileSync('git', ['reset', '--hard', 'main'], { cwd, stdio: 'pipe' });
    const head = git(['rev-parse', 'HEAD']);
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    // origin/feature/x todavía apunta al SHA viejo (con commits); eso no importa para el rango vacío.
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: mainSha } },   // reconcile
        { object: { sha: mainSha } },   // publish paso 1 (no se llega porque empty)
      ]},
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, merge: true, noVerify: true, reason: 'test' });
    expect(code).toBe(0);
    // Solo lectura (reconcile GET heads/main); sin escrituras (empty return antes de publish).
    const writes = calls.filter((c) => c.method === 'POST' || c.method === 'PATCH' || c.method === 'PUT');
    expect(writes).toEqual([]);
    const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(stdout).toContain('ℹ️  --merge omitido: rango vacío.');
    logSpy.mockRestore();
  });
});
