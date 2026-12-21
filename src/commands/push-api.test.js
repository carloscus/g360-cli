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
// Helper: define una cola de respuestas para un endpoint que se consulta
// varias veces (caso --ff-main: GET heads/main se llama reconcile/paso1/verify).
// El primer elemento de la cola se entrega en la primera llamada, el segundo
// en la segunda, etc.; si se agota, lanza error (no repite el último) para
// detectar lecturas de más o de menos y no ocultar colas mal dimensionadas.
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', noVerify: true, reason: 'test' });
    expect(code).toBe(0);
    expect(calls.find((c) => c.method === 'POST' || c.method === 'PATCH')).toBeUndefined();
  });

  it('--no-verify por CLI (verify:false) avanza en dry-run, sin escrituras', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', verify: false, reason: 'test' });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, 'no-pr': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
    expect(calls.find((c) => c.endpoint && c.endpoint.includes('/pulls'))).toBeUndefined();
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  it('rama main bloquea duro (exit 1)', async () => {
    setupRepo('main');
    const code = await pushApi({ dir: cwd, repo: 'o/r', noVerify: true, reason: 'test' });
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
      const code = await pushApi({ dir: cwd, repo: 'o/r', verify: 'exit 1', apply: true, 'audit-file': path.join(cwd, 'audit.jsonl') });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/sub/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
  });

  it('salida JSON en plan (dry-run)', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', json: true, noVerify: true, reason: 'test' });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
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
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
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
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('Verify-remote falló');
      // sha solo se confirma si publicado Y verificado: verify-remote falló → sha null, outcome failed.
      const auditContent = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
      const auditLines = auditContent.split('\n').filter(Boolean);
      expect(auditLines.length).toBe(1);
      const audit = JSON.parse(auditLines[0]);
      expect(audit.sha).toBeNull();
      expect(audit.outcome).toBe('failed');
      expect(audit.verifyResult).toBe('skipped');
      expect(audit.error).not.toBeNull();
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, ff: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
    expect(git(['rev-parse', 'refs/remotes/origin/feature/x'])).toBe(head);
  });

  // --- Q-023b1: --no-verify requiere --reason + audit JSONL + reconciled ---

  it('--no-verify sin --reason aborta antes de ghUser (exit 1, sin llamadas ni audit)', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit.jsonl');
    // Los mocks comparten estado entre tests: limpiar antes de la aserción.
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, noVerify: true, 'audit-file': auditFile });
    expect(code).toBe(1);
    expect(ghMock.ghUser).not.toHaveBeenCalled();
    expect(ghMock.ghApi).not.toHaveBeenCalled();
    expect(fs.existsSync(auditFile)).toBe(false);
  });

  it('--no-verify con --reason registra el motivo en una línea JSONL de audit', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const auditFile = path.join(cwd, 'audit.jsonl');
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'publicación aprobada para Q-023', 'audit-file': auditFile });
    expect(code).toBe(0);
    expect(ghMock.ghUser).toHaveBeenCalled();
    const content = fs.readFileSync(auditFile, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.noVerify).toBe(true);
    expect(parsed.noVerifyReason).toBe('publicación aprobada para Q-023');
    expect(parsed.actor).toBe('user');
    expect(parsed.repo).toBe('o/r');
    expect(parsed.outcome).toBe('published');
    expect(parsed.verifyResult).toBe('skipped');
    expect(parsed.error).toBeNull();
  });

  it('apply escribe exactamente una línea de audit sin tokens', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const auditFile = path.join(cwd, 'audit.jsonl');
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
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
    expect(code).toBe(0);
    const content = fs.readFileSync(auditFile, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    JSON.parse(lines[0]); // debe ser JSON válido
    expect(content).not.toContain('ghp_');
    expect(content).not.toContain('***REDACTED***');
  });

  it('fallo al escribir audit avisa sin cambiar un publish exitoso', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    // audit-file es un directorio existente: append falla.
    const auditFile = cwd;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(0);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('No se pudo escribir el audit log');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--json con reconcile cambiado emite campo reconciled en stdout y evidencia en stderr', async () => {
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
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: remoteMain } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, json: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(0);
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      const stderr = errSpy.mock.calls.map((args) => String(args[0])).join('\n');
      // stdout: UN solo documento JSON (pretty-print multi-línea) con reconciled
      const planDoc = JSON.parse(stdout);
      expect(planDoc.reconciled).toEqual({ changed: true, remoteBaseSha: remoteMain });
      // stderr: contiene la evidencia de reconcile
      expect(stderr).toContain('reconciliada');
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  // --- Q-024a: --ff-main / --allow-main ---

  it('(FF-02) --allow-main --ff publica main directo y omite PR', async () => {
    setupRepo('main'); // main = initial + 2 commits = HEAD, origin/main = initial
    execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
    commit('avance en main 1');
    commit('avance en main 2');
    const baseSha = git(['rev-parse', 'main~2']); // initial commit (base = origin/main)
    const head = git(['rev-parse', 'HEAD']); // C2 (main adelantado 2 commits sobre initial)
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const commitASha = git(['rev-list', '--reverse', `${baseSha}..HEAD`]).split('\n').filter(Boolean)[0];
    // GET heads/main se llama 3 veces: reconcile, publish paso 1, verify post-PATCH.
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: baseSha } },   // reconcile (no mueve origin/main, ya == remoto)
        { object: { sha: baseSha } },   // publish paso 1 (valida base)
        { object: { sha: head }, ref: 'refs/heads/main' }, // verify post-PATCH
      ]},
      'GET repos/o/r/git/matching-refs/heads/main': [{ ref: 'refs/heads/main', object: { sha: baseSha } }],
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('avance en main 1') ? commitASha : head }),
      'PATCH repos/o/r/git/refs/heads/main': { object: { ref: 'refs/heads/main', sha: head } },
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/main', sha: head } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'main', base: 'main', apply: true, 'allow-main': true, ff: true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
    // Sin PR (/pulls nunca se llama).
    expect(calls.find((c) => c.endpoint && c.endpoint.includes('/pulls'))).toBeUndefined();
    // origin/main avanzó al head publicado.
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(head);
    const content = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
    const audit = JSON.parse(content.split('\n').filter(Boolean)[0]);
    expect(audit.outcome).toBe('published');
    expect(audit.ffMain).toBeNull();
    expect(audit.sha).toBe(head);
  });

  it('--ff-main happy publica rama, avanza main, verifica y audita sin tocar main local', async () => {
    setupRepo(); // feature/x = C2 sobre main C0, origin/main = C0
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']); // C2
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const mainLocalBefore = git(['rev-parse', 'main']); // refs/heads/main local intacto (C0)
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } }, // reconcileBaseTrackingRef
        { object: { sha: originMain } }, // publish paso 1 (base)
        { object: { sha: originMain } }, // fastForwardMain pre-check
        { object: { sha: head } },       // fastForwardMain verify post-PATCH
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'PATCH repos/o/r/git/refs/heads/main': { object: { ref: 'refs/heads/main', sha: head } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(0);
      // Sin PR.
      expect(calls.find((c) => c.endpoint && c.endpoint.includes('/pulls'))).toBeUndefined();
      // PATCH de main sin force:true.
      const patchMain = calls.find((c) => c.method === 'PATCH' && c.endpoint === 'repos/o/r/git/refs/heads/main');
      expect(patchMain).toBeDefined();
      expect(patchMain.body).toEqual({ sha: head, force: false });
      // origin/main avanzó al head.
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(head);
      // refs/heads/main local NO se modifica.
      expect(git(['rev-parse', 'main'])).toBe(mainLocalBefore);
      // GET heads/main exactamente 4 veces: reconcile, publish paso 1,
      // fastForwardMain pre-check y verify post-PATCH.
      expect(calls.filter((c) => c.method === 'GET' && c.endpoint === 'repos/o/r/git/ref/heads/main')).toHaveLength(4);
      const content = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
      const audit = JSON.parse(content.split('\n').filter(Boolean)[0]);
      expect(audit.outcome).toBe('published');
      expect(audit.sha).toBe(head);
      expect(audit.ffMain).toEqual({ from: originMain, to: head });
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main pre-check mismatch aborta sin PATCH de main', async () => {
    setupRepo(); // feature/x = C2 sobre main C0, origin/main = C0
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const otroSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; // remoto main "cambió"
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } }, // reconcile
        { object: { sha: originMain } }, // publish paso 1
        { object: { sha: otroSha } },    // fastForwardMain pre-check -> difiere de baseSha
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(1);
      // Sin PATCH de main.
      expect(calls.find((c) => c.method === 'PATCH' && c.endpoint === 'repos/o/r/git/refs/heads/main')).toBeUndefined();
      // origin/main intacto.
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMain);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain(otroSha.substring(0, 7));
      expect(joined).toContain(originMain.substring(0, 7));
      expect(joined).toContain('ya quedó publicada; main no se modificó');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main PATCH 422 relee main y aborta sin reintentar', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const actualSha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'; // main tras relectura
    const err422 = new Error('HTTP 422');
    err422.status = 422;
    err422.stderr = 'HTTP 422';
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } }, // reconcile
        { object: { sha: originMain } }, // publish paso 1
        { object: { sha: originMain } }, // fastForwardMain pre-check
        { object: { sha: actualSha } },  // relectura tras error del PATCH
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'PATCH repos/o/r/git/refs/heads/main': err422,
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(1);
      // UN solo PATCH de main (sin reintento).
      const patches = calls.filter((c) => c.method === 'PATCH' && c.endpoint === 'repos/o/r/git/refs/heads/main');
      expect(patches.length).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('paso ff-main');
      expect(joined).toContain('PATCH de main falló');
      expect(joined).toContain(actualSha.substring(0, 7));
      expect(joined).toContain(head.substring(0, 7));
      // origin/main intacto (no se actualizó tracking).
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMain);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main PATCH con error de red relee main y aborta sin reintentar', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const actualSha = 'cccccccccccccccccccccccccccccccccccccccc';
    const errRed = new Error('connection reset');
    errRed.code = 'ECONNRESET';
    errRed.stderr = 'connection reset';
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } },
        { object: { sha: originMain } },
        { object: { sha: originMain } },
        { object: { sha: actualSha } },
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'PATCH repos/o/r/git/refs/heads/main': errRed,
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(1);
      const patches = calls.filter((c) => c.method === 'PATCH' && c.endpoint === 'repos/o/r/git/refs/heads/main');
      expect(patches.length).toBe(1);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('paso ff-main');
      expect(joined).toContain('PATCH de main falló');
      expect(joined).toContain(actualSha.substring(0, 7));
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMain);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main post-verify mismatch devuelve exit 1', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const otroSha = 'dddddddddddddddddddddddddddddddddddddddd'; // GET post-PATCH != head
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } }, // reconcile
        { object: { sha: originMain } }, // publish paso 1
        { object: { sha: originMain } }, // fastForwardMain pre-check
        { object: { sha: otroSha } },    // verify post-PATCH: difiere de head
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'b' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'PATCH repos/o/r/git/refs/heads/main': { object: { ref: 'refs/heads/main', sha: head } },
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
      expect(code).toBe(1);
      // origin/main NO actualizado (verify falló antes de updateMainTrackingRef).
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMain);
      const content = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
      const audit = JSON.parse(content.split('\n').filter(Boolean)[0]);
      expect(audit.outcome).toBe('failed');
      expect(audit.sha).toBe(head); // rama verificada antes de fallar ff-main
      expect(audit.ffMain).toBeNull();
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('Verify-remote de --ff-main falló');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main con base distinta de main falla antes de API', async () => {
    setupRepo('develop'); // develop válido, origin/develop = HEAD de develop
    const head = git(['rev-parse', 'HEAD']);
    // ghUser y ghApi NO deben llamarse (fallo sin API).
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'develop', base: 'develop', apply: true, 'ff-main': true, noVerify: true, reason: 'test' });
      expect(code).toBe(1);
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('--ff-main requiere --base main');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--ff-main en dry-run no escribe y muestra intención', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']); // C2
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', 'ff-main': true, noVerify: true, reason: 'test' });
      expect(code).toBe(0);
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      expect(stdout).toContain('--ff-main: main remoto');
      // Sin PATCH/POST (dry-run, no escrituras).
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      // Refs intactas.
      expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(originMain);
      expect(git(['rev-parse', 'main'])).toBe(git(['rev-parse', 'refs/remotes/origin/main']));
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('--json dry-run incluye ffMain y allowMain sin contaminar stdout', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']);
    const run = async (opts) => {
      ghMock.ghUser.mockClear();
      ghMock.ghApi.mockClear();
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const code = await pushApi({ dir: cwd, repo: 'o/r', json: true, noVerify: true, reason: 'test', ...opts });
        expect(code).toBe(0);
        const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
        return JSON.parse(stdout);
      } finally {
        logSpy.mockRestore();
      }
    };
    // ffMain off, allowMain off
    const p1 = await run({ ffMain: false, allowMain: false });
    expect(p1.ffMain).toBeNull();
    expect(p1.allowMain).toBe(false);
    // ffMain on, no empty -> {from, to}
    const p2 = await run({ 'ff-main': true, allowMain: false });
    expect(p2.ffMain).toEqual({ from: originMain, to: head });
    expect(p2.allowMain).toBe(false);
    // allowMain on
    const p3 = await run({ 'ff-main': false, 'allow-main': true });
    expect(p3.ffMain).toBeNull();
    expect(p3.allowMain).toBe(true);
    // Sin escrituras remotas en dry-run.
    expect(ghMock.ghApi).not.toHaveBeenCalled();
  });

  // fortalecer: rama main bloquea duro (exit 1), mensaje menciona --allow-main y no hay escrituras
  it('rama main bloquea duro (exit 1): menciona --allow-main y no hay escrituras', async () => {
    setupRepo('main');
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: originMain } },
    });
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'main', base: 'main', apply: true, noVerify: true, reason: 'test' });
      expect(code).toBe(1);
      // Sin escrituras (solo lectura de reconcile, si acaso).
      const escrituras = calls.filter((c) => c.method === 'POST' || c.method === 'PATCH');
      expect(escrituras).toEqual([]);
      const joined = errSpy.mock.calls.map((args) => String(args[0])).join(' ');
      expect(joined).toContain('--allow-main');
    } finally {
      errSpy.mockRestore();
    }
  });

  // H-07 / FF-06: --pr (default true) + --ff-main omite el PR (sin llamadas a /pulls).
  it('--pr por defecto + --ff-main omite el PR sin llamar a pulls', async () => {
    setupRepo(); // feature/x = C2 sobre main C0, origin/main = C0
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']); // C0
    const head = git(['rev-parse', 'HEAD']); // C2
    const headTree = git(['rev-parse', `${head}^{tree}`]);
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const calls = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { $seq: [
        { object: { sha: originMain } }, // reconcileBaseTrackingRef
        { object: { sha: originMain } }, // publish paso 1 (base)
        { object: { sha: originMain } }, // fastForwardMain pre-check
        { object: { sha: head } },       // fastForwardMain verify post-PATCH
      ]},
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'GET repos/o/r/git/ref/heads/feature/x': { object: { sha: head }, ref: 'refs/heads/feature/x' },
      'POST repos/o/r/git/blobs': { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      'POST repos/o/r/git/trees': { sha: headTree },
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('A') ? commitASha : head }),
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
      'PATCH repos/o/r/git/refs/heads/main': { object: { ref: 'refs/heads/main', sha: head } },
    });
    const code = await pushApi({ dir: cwd, repo: 'o/r', branch: 'feature/x', base: 'main', apply: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': path.join(cwd, 'audit.jsonl') });
    expect(code).toBe(0);
    // --ff-main omite el PR: nunca se llama a /pulls.
    expect(calls.find((c) => c.endpoint && c.endpoint.includes('/pulls'))).toBeUndefined();
    const patchMain = calls.find((c) => c.method === 'PATCH' && c.endpoint === 'repos/o/r/git/refs/heads/main');
    expect(patchMain).toBeDefined();
    expect(patchMain.body).toEqual({ sha: head, force: false });
    expect(git(['rev-parse', 'refs/remotes/origin/main'])).toBe(head);
    const content = fs.readFileSync(path.join(cwd, 'audit.jsonl'), 'utf8');
    const audit = JSON.parse(content.split('\n').filter(Boolean)[0]);
    expect(audit.outcome).toBe('published');
    expect(audit.ffMain).toEqual({ from: originMain, to: head });
  });
});
