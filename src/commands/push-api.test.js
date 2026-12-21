/**
 * @file src/commands/push-api.test.js
 * @description Tests del comando push-api: repo git real en fs.mkdtemp,
 * `gh` fake (sin red, sin `gh` real), cobertura de casos ADV-010.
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

import { pushApi } from './push-api.js';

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
function fakeGH(responses) {
  calls.length = 0;
  ghMock.ghApi.mockImplementation(async (endpoint, method, body) => {
    calls.push({ endpoint, method, body });
    const key = `${method} ${endpoint}`;
    let resp = responses[key];
    if (resp === undefined) throw new Error(`no fixture para ${key}`);
    if (resp instanceof Error) throw resp;
    if (typeof resp === 'function') resp = resp(body);
    return resp;
  });
  ghMock.ghUser.mockResolvedValue({ login: 'user' });
  return calls;
}

describe('comando push-api', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-cmd-test-'));
    tmpDirs.push(cwd);
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  it('dry-run por defecto: no toca ref, exit 0', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', noVerify: true });
    expect(code).toBe(0);
    expect(calls.find((c) => c.method === 'POST' || c.method === 'PATCH')).toBeUndefined();
  });

  it('--no-verify por CLI (verify:false) avanza en dry-run, sin escrituras', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', verify: false });
    expect(code).toBe(0);
    expect(calls.find((c) => c.method === 'POST' || c.method === 'PATCH')).toBeUndefined();
  });

  it('--apply publica secuencia completa y PR', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 5, html_url: 'https://github.com/o/r/pull/5' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true });
    expect(code).toBe(0);
    const refCreate = calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs');
    expect(refCreate.body.force).toBeUndefined();
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/pulls')).toBeDefined();
    // verify-remote igualó el tracking ref local a HEAD.
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  it('--no-pr no crea PR', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, 'no-pr': true, noVerify: true });
    expect(code).toBe(0);
    expect(calls.find((c) => c.endpoint && c.endpoint.includes('/pulls'))).toBeUndefined();
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  it('rama main bloquea duro (exit 1)', async () => {
    setupRepo('main');
    const code = await pushApi({ dir: cwd, repo: 'o/r', noVerify: true });
    expect(code).toBe(1);
  });

  it('faltando --verify y --no-verify aborta (exit 1)', async () => {
    setupRepo();
    const code = await pushApi({ dir: cwd, repo: 'o/r' });
    expect(code).toBe(1);
  });

  it('--verify que falla aborta sin publicar (C1: mensaje accionable, sin err is not defined)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', verify: 'exit 1', apply: true });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('Verificación falló');
      expect(joined).not.toContain('err is not defined');
    } finally {
      errSpy.mockRestore();
    }
    expect(calls.find((c) => c.method === 'POST')).toBeUndefined();
  });

  it('idempotente: ref == HEAD continúa con PR (reporta existente)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: head } }],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [{ number: 3, html_url: 'https://github.com/o/r/pull/3', head: { ref: 'feature/x' }, base: { ref: 'main' } }],
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, noVerify: true });
    expect(code).toBe(0);
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs')).toBeUndefined();
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  it('rama con "/" en el nombre funciona', async () => {
    setupRepo('feature/sub/x');
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/sub/x': [],
      'GET repos/o/r/git/ref/heads/feature/sub/x': { object: { sha: head }, ref: 'refs/heads/feature/sub/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/sub/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fsub%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/sub/x', base: 'main', apply: true, noVerify: true });
    expect(code).toBe(0);
  });

  it('salida JSON en plan (dry-run)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', json: true, noVerify: true });
    expect(code).toBe(0);
  });

  // --- Q-023a: reconcile de tracking refs + verify-remote final ---

  it('apply reconcilia origin/base desactualizado y deja los tracking refs iguales al remoto', async () => {
    // Remoto main = C1 (ancestro de HEAD de feature/x). origin/main local = C0 (desactualizado).
    execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd, stdio: 'pipe' });
    commit('inicial');        // C0
    const c0 = git(['rev-parse', 'main']);
    commit('avance en main'); // C1, remoto de main (ancestro de feature/x)
    const remoteMain = git(['rev-parse', 'main']);
    execFileSync('git', ['checkout', '-b', 'feature/x'], { cwd, stdio: 'pipe' });
    commit('A');
    commit('B');              // HEAD = B, sobre C1
    const head = git(['rev-parse', 'HEAD']);
    execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
    // origin/main apunta a C0 (desactualizado vs remoto C1).
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', c0], { cwd, stdio: 'pipe' });
    execFileSync('git', ['checkout', 'feature/x'], { cwd, stdio: 'pipe' });

    const commitASha = git(['rev-parse', 'HEAD~1']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: remoteMain } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: git(['rev-parse', `${head}^{tree}`]) },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true });
    expect(code).toBe(0);
    // origin/base quedó igualada al remoto.
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(remoteMain);
    // origin/<branch> quedó igualada al HEAD verificado.
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/pulls')).toBeDefined();
  });

  it('apply aborta con mensaje fetch/rebase si la base remota avanzó más allá de HEAD', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd, stdio: 'pipe' });
    commit('initial'); // M1
    const m1 = git(['rev-parse', 'main']);
    execFileSync('git', ['checkout', '-b', 'feature/x'], { cwd, stdio: 'pipe' });
    commit('A'); // HEAD = A
    const head = git(['rev-parse', 'HEAD']);
    execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
    commit('avance en main'); // M2 no ancestro de feature/x
    const remoteMain = git(['rev-parse', 'main']);
    // origin/main = M1 (viejo). El remoto dice M2 (avanzó más allá de HEAD).
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', m1], { cwd, stdio: 'pipe' });
    execFileSync('git', ['checkout', 'feature/x'], { cwd, stdio: 'pipe' });

    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: remoteMain } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('no es ancestro');
      expect(joined).toContain('git fetch origin');
    } finally {
      errSpy.mockRestore();
    }
    // origin/base quedó igualada al remoto a pesar del aborto.
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(remoteMain);
    // Sin POST/PATCH de refs (se abortó antes de publicar).
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs')).toBeUndefined();
    expect(calls.find((c) => c.method === 'PATCH')).toBeUndefined();
  });

  it('apply crea origin/base si falta pero el objeto remoto existe localmente', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    // Borrar el tracking ref de base: debe recrearse en reconcile.
    execFileSync('git', ['update-ref', '-d', 'refs/remotes/origin/main'], { cwd, stdio: 'pipe' });

    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true });
    expect(code).toBe(0);
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(mainSha);
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  it('apply verifica la ref remota y devuelve exit 1 si el SHA difiere', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const otroSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: otroSha }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('Verify-remote falló');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('apply --ff actualiza origin/branch al SHA remoto verificado', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    // origin/<branch> y remoto apuntan a mainSha (SHA anterior); --ff avanza a head.
    execFileSync('git', ['update-ref', `refs/remotes/origin/feature/x`, mainSha], { cwd, stdio: 'pipe' });

    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: mainSha } }],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/trees': () => ({ sha: git(['rev-parse', `${head}^{tree}`]) }),
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'PATCH repos/o/r/git/refs/heads/feature/x': { object: { sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, ff: true, noVerify: true });
    expect(code).toBe(0);
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });
});
