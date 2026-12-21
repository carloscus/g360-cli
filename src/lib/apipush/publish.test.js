/**
 * @file src/lib/apipush/publish.test.js
 * @description Tests de publish con `gh` fake (DI): sin red, sin `gh` real.
 * Cubre: sha:null, >1000 entradas → abort, PATCH/--ff, ramas con `/`,
 * 422 en ref (relee remoto y publica SHA actual), árbol vacío.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { publish, PublishError, reconcileBaseTrackingRef } from './publish.js';
import { buildPlan, PreconditionError } from './plan.js';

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
  execFileSync('git', ['checkout', '-b', branchName], { cwd, stdio: 'pipe' });
  commit('A');
  commit('B');
  execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
  const mainSha = git(['rev-parse', 'main']);
  const featSha = git(['rev-parse', branchName]);
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', mainSha], { cwd, stdio: 'pipe' });
  execFileSync('git', ['update-ref', `refs/remotes/origin/${branchName}`, featSha], { cwd, stdio: 'pipe' });
  execFileSync('git', ['checkout', branchName], { cwd, stdio: 'pipe' });
  return { mainSha, featSha, head: featSha };
}

function makePlan(overrides) {
  const base = 'main';
  const commit = {
    sha: overrides.head,
    parents: [overrides.baseSha],
    message: 'commit B',
    tree: overrides.treeSha,
    author: { name: 'T', email: 't@t.com', date: '2026-01-01T00:00:00+00:00' },
    committer: { name: 'T', email: 't@t.com', date: '2026-01-01T00:00:00+00:00' },
  };
  return {
    cwd, slug: 'o/r', owner: 'o', branch: 'feature/x', branchName: 'feature/x', base, baseSha: overrides.baseSha, head: overrides.head,
    commits: [commit],
    entries: overrides.entries,
    remoteDestSha: null,
    dryRun: false, empty: false, verifyCmd: null, ff: false, pr: false,
    prTitle: undefined, prBody: undefined,
    ...overrides,
  };
}

describe('publish', () => {
  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-pub-test-'));
    tmpDirs.push(cwd);
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
  });

  const calls = [];
  function fakeGH(responses) {
    calls.length = 0;
    return async (endpoint, method, body) => {
      calls.push({ endpoint, method, body });
      const key = `${method} ${endpoint}`;
      let resp = responses[key];
      if (resp === undefined) throw new Error(`no fixture para ${key}`);
      if (resp instanceof Error) throw resp;
      if (typeof resp === 'function') resp = resp(body);
      return resp;
    };
  }

  it('publica secuencia completa: blobs, trees, commits, ref (POST), sin force', async () => {
    const { mainSha, head } = await setupRepo();
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const plan = makePlan({
      head, baseSha: mainSha, treeSha,
      entries: [{ commit: head, parent: mainSha, entries: [], message: 'commit B', author: {}, committer: {} }],
    });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': { sha: head },
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
    });
    const res = await publish(plan, gh, { apply: true });
    expect(res.published).toBe(true);
    expect(res.step).toBe('ref-created');
    const refCreate = calls.find((c) => c.endpoint === 'repos/o/r/git/refs' && c.method === 'POST');
    expect(refCreate.body.force).toBeUndefined();
    expect(refCreate.body.ref).toBe('refs/heads/feature/x');
    expect(refCreate.body.sha).toBe(head);
  });

  it('idempotente: ref ya == HEAD → salta creación de ref', async () => {
    const { mainSha, head } = await setupRepo();
    const plan = makePlan({ head, baseSha: mainSha, treeSha: 't', entries: [] });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: head } }],
    });
    const res = await publish(plan, gh, { apply: true });
    expect(res.skipped).toBe(true);
    expect(res.published).toBe(false);
    expect(calls.find((c) => c.endpoint === 'repos/o/r/git/refs')).toBeUndefined();
  });

  it('distinto SHA sin --ff → aborta sin tocar la ref', async () => {
    const { mainSha, head } = await setupRepo();
    const plan = makePlan({ head, baseSha: mainSha, treeSha: 't', entries: [] });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: '2222222222222222222222222222222222222222' } }],
    });
    await expect(publish(plan, gh, { apply: true })).rejects.toThrow(/ya existe/);
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs')).toBeUndefined();
  });

  it('--ff válido hace PATCH con force:false y no POST (sube commits antes del PATCH)', async () => {
    const { mainSha, head } = await setupRepo();
    const commitASha = git(['rev-parse', 'HEAD~1']);
    const treeVacio = git(['rev-parse', `${head}^{tree}`]);
    const plan = buildPlan({
      cwd, repo: 'o/r', branch: 'feature/x', base: 'main',
      dryRun: false, verify: null, noVerify: true, ff: true, pr: false,
      prTitle: undefined, prBody: undefined,
    });
    Object.assign(plan, { slug: 'o/r', owner: 'o' });
    // mainSha es ancestro de head → --ff válido: se suben commits antes del PATCH.
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: mainSha } }],
      'POST repos/o/r/git/trees': () => ({ sha: treeVacio }),
      'POST repos/o/r/git/commits': (body) => ({ sha: body.message.startsWith('B') ? head : commitASha }),
      'PATCH repos/o/r/git/refs/heads/feature/x': { object: { sha: head } },
    });
    const res = await publish(plan, gh, { apply: true, remoteDestSha: plan.remoteDestSha });
    expect(res.step).toBe('ref-ff-patched');
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch.body.force).toBe(false);
    expect(patch.body.sha).toBe(head);
    expect(calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs')).toBeUndefined();
    const patchIdx = calls.findIndex((c) => c.method === 'PATCH');
    const uploadsBefore = calls.slice(0, patchIdx).filter((c) => c.method === 'POST' && (c.endpoint.includes('/git/trees') || c.endpoint.includes('/git/commits')));
    expect(uploadsBefore.length).toBeGreaterThan(0);
  });

  it('422 al crear ref: relee matching-refs y lanza PublishError con SHA remoto', async () => {
    const { mainSha, head } = await setupRepo();
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const remoteSha = '4444444444444444444444444444444444444444';
    const plan = makePlan({
      head, baseSha: mainSha, treeSha,
      entries: [{ commit: head, parent: mainSha, entries: [], message: 'commit B', author: {}, committer: {} }],
    });
    const err422 = new Error('ref already exists');
    err422.exitCode = 422;
    let matchingCalls = 0;
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': () => {
        matchingCalls++;
        return matchingCalls === 1 ? [] : [{ ref: 'refs/heads/feature/x', object: { sha: remoteSha } }];
      },
      'POST repos/o/r/git/trees': () => ({ sha: treeSha }),
      'POST repos/o/r/git/commits': () => ({ sha: head }),
      'POST repos/o/r/git/refs': err422,
    });
    let err;
    try { await publish(plan, gh, { apply: true }); } catch (e) { err = e; }
    expect(err.name).toBe('PublishError');
    expect(err.step).toBe('ref-create');
    expect(err.message).toContain(remoteSha.substring(0, 7));
    const postRef = calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/git/refs');
    expect(postRef).toBeDefined();
    // Después del 422 se relee el estado remoto mediante matching-refs.
    const matchingAfter = calls.filter((c) => c.method === 'GET' && c.endpoint === 'repos/o/r/git/matching-refs/heads/feature/x');
    expect(matchingAfter.length).toBeGreaterThanOrEqual(2);
  });

  it('422 al crear ref con lista vacía de matching-refs → mensaje "desconocido"', async () => {
    const { mainSha, head } = await setupRepo();
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const plan = makePlan({
      head, baseSha: mainSha, treeSha,
      entries: [{ commit: head, parent: mainSha, entries: [], message: 'commit B', author: {}, committer: {} }],
    });
    const err422 = new Error('ref already exists');
    err422.exitCode = 422;
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'POST repos/o/r/git/trees': () => ({ sha: treeSha }),
      'POST repos/o/r/git/commits': () => ({ sha: head }),
      'POST repos/o/r/git/refs': err422,
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
    });
    let err;
    try { await publish(plan, gh, { apply: true }); } catch (e) { err = e; }
    expect(err.name).toBe('PublishError');
    expect(err.step).toBe('ref-create');
    expect(err.message).toContain('desconocido');
  });

  it('--ff: SHA remoto no es la base ni está en el rango local → aborta (isBaseOrInRange)', async () => {
    const { mainSha, head } = await setupRepo();
    const plan = makePlan({ head, baseSha: mainSha, ff: true, treeSha: 't', entries: [] });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [{ ref: 'refs/heads/feature/x', object: { sha: '3333333333333333333333333333333333333333' } }],
    });
    await expect(publish(plan, gh, { apply: true })).rejects.toThrow(/no es la base main/);
  });

  it('sha:null para entradas borradas (no POST de blob)', async () => {
    const { mainSha, head } = await setupRepo();
    const treeSha = git(['rev-parse', `${head}^{tree}`]);
    const plan = makePlan({
      head, baseSha: mainSha, treeSha,
      entries: [{ commit: head, parent: mainSha, entries: [{ path: 'borrado.txt', mode: '100644', type: 'blob', sha: null, delete: true }], message: 'm', author: {}, committer: {} }],
    });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
      'POST repos/o/r/git/trees': { sha: treeSha },
      'POST repos/o/r/git/commits': { sha: head },
      'POST repos/o/r/git/refs': { object: { ref: 'refs/heads/feature/x', sha: head } },
    });
    await publish(plan, gh, { apply: true });
    const treeCall = calls.find((c) => c.endpoint === 'repos/o/r/git/trees');
    expect(treeCall.body.tree).toContainEqual(expect.objectContaining({ path: 'borrado.txt', sha: null }));
    expect(calls.find((c) => c.endpoint === 'repos/o/r/git/blobs')).toBeUndefined();
  });

  it('más de 1000 entradas por tree → aborta', async () => {
    const { mainSha, head } = await setupRepo();
    const many = Array.from({ length: 1001 }, (_, i) => ({ path: `f${i}.txt`, mode: '100644', type: 'blob', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));
    const plan = makePlan({ head, baseSha: mainSha, treeSha: 't', entries: [{ commit: head, parent: mainSha, entries: many, message: 'm', author: {}, committer: {} }] });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: mainSha } },
      'GET repos/o/r/git/matching-refs/heads/feature/x': [],
    });
    await expect(publish(plan, gh, { apply: true })).rejects.toThrow(/1000 entradas/);
  });

  // --- Q-023b1 D3: validar object.sha en ref-base de publish() ---
  it('ref-base sin object.sha válido lanza PublishError (step ref-base), no TypeError', async () => {
    const { mainSha } = await setupRepo();
    const plan = makePlan({ head: mainSha, baseSha: mainSha, treeSha: 't', entries: [] });
    // Respuesta malformada: sin object / sin object.sha.
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': {},
    });
    let err;
    try { await publish(plan, gh, { apply: true }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PublishError);
    expect(err.step).toBe('ref-base');
    expect(err.message).toContain('sin object.sha válido');
    expect(err.message).not.toContain('TypeError');
  });

  it('ref-base con object.sha nulo lanza PublishError (step ref-base)', async () => {
    const { mainSha } = await setupRepo();
    const plan = makePlan({ head: mainSha, baseSha: mainSha, treeSha: 't', entries: [] });
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: null } },
    });
    let err;
    try { await publish(plan, gh, { apply: true }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PublishError);
    expect(err.step).toBe('ref-base');
  });

  // --- Q-023b2 D1: envolver fallo de transporte de gh en reconcile ---
  it('reconcileBaseTrackingRef: gh lanza → PreconditionError con endpoint y detalle (token redactado)', async () => {
    await setupRepo();
    const gh = async () => { throw new Error('boom ghp_123456'); };
    let err;
    try { await reconcileBaseTrackingRef({ cwd, slug: 'o/r', base: 'main', gh }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PreconditionError);
    expect(err.isPrecondition).toBe(true);
    expect(err.message).toContain('repos/o/r/git/ref/heads/main');
    expect(err.message).toContain('boom');
    expect(err.message).not.toContain('ghp_');
    expect(err.message).toContain('***REDACTED***');
  });
});
