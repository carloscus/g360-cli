/**
 * @file src/lib/apipush/pr.test.js
 * @description Tests de ensurePr, mergePullRequest y verifyMergedMain con `gh` fake (DI): sin red.
 * Cubre: 422 PR ya existe, PR existente, búsqueda por head:base, merge PUT y 405/409/404, verifyMergedMain.
 */

import { describe, it, expect } from 'vitest';
import { ensurePr, mergePullRequest, verifyMergedMain } from './pr.js';

function makePlan(overrides = {}) {
  return {
    slug: 'o/r', owner: 'o', branchName: 'feature/x', base: 'main',
    commits: [{ sha: '1111111111111111111111111111111111111111', message: 'título del commit\ncuerpo' }],
    ...overrides,
  };
}

const calls = [];
function fakeGH(responses) {
  calls.length = 0;
  return async (endpoint, method, body) => {
    calls.push({ endpoint, method, body });
    const key = `${method} ${endpoint}`;
    const resp = responses[key];
    if (resp === undefined) throw new Error(`no fixture para ${key}`);
    if (resp instanceof Error) throw resp;
    return resp;
  };
}

describe('ensurePr', () => {
  it('crea PR cuando no existe', async () => {
    const plan = makePlan();
    const gh = fakeGH({
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 42, html_url: 'https://github.com/o/r/pull/42' },
    });
    const res = await ensurePr(plan, gh, '1111111111111111111111111111111111111111');
    expect(res.created).toBe(true);
    expect(res.existing).toBe(false);
    expect(res.number).toBe(42);
    const post = calls.find((c) => c.method === 'POST' && c.endpoint === 'repos/o/r/pulls');
    expect(post.body.head).toBe('o:feature/x');
    expect(post.body.base).toBe('main');
  });

  it('reporta PR existente sin error (422 already exists → GET)', async () => {
    const plan = makePlan();
    const postErr = new Error('already exists');
    postErr.exitCode = 422;
    const gh = fakeGH({
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': postErr,
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [{ number: 7, html_url: 'https://github.com/o/r/pull/7', head: { ref: 'feature/x' }, base: { ref: 'main' } }],
    });
    const res = await ensurePr(plan, gh, 'head');
    expect(res.created).toBe(false);
    expect(res.existing).toBe(true);
    expect(res.number).toBe(7);
  });

  it('PR ya existe detectado por GET (no error)', async () => {
    const plan = makePlan();
    const gh = fakeGH({
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [{ number: 9, html_url: 'https://github.com/o/r/pull/9', head: { ref: 'feature/x' }, base: { ref: 'main' } }],
    });
    const res = await ensurePr(plan, gh, 'head');
    expect(res.existing).toBe(true);
    expect(res.created).toBe(false);
    expect(res.number).toBe(9);
    expect(calls.find((c) => c.method === 'POST')).toBeUndefined();
  });

  it('usa pr-title y pr-body si se proveen', async () => {
    const plan = makePlan({ prTitle: 'título custom', prBody: 'cuerpo custom' });
    const gh = fakeGH({
      'GET repos/o/r/pulls?state=open&head=o%3Afeature%2Fx&base=main': [],
      'POST repos/o/r/pulls': { number: 1, html_url: 'u' },
    });
    await ensurePr(plan, gh, 'head');
    const post = calls.find((c) => c.method === 'POST');
    expect(post.body.title).toBe('título custom');
    expect(post.body.body).toBe('cuerpo custom');
  });
});

describe('mergePullRequest', () => {
  const plan = makePlan();
  const headSha = '1111111111111111111111111111111111111111';
  const logEvidence = () => {};

  it('PUT exacto 1 sola vez con body {sha, merge_method} (merge)', async () => {
    const gh = fakeGH({
      'PUT repos/o/r/pulls/3/merge': { merged: true, sha: '2222222222222222222222222222222222222222', message: 'Mergeado' },
    });
    const res = await mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence });
    expect(res).toEqual({ merged: true, sha: '2222222222222222222222222222222222222222', message: 'Mergeado' });
    const puts = calls.filter((c) => c.method === 'PUT' && c.endpoint === 'repos/o/r/pulls/3/merge');
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toEqual({ sha: headSha, merge_method: 'merge' });
    expect(puts[0].body.force).toBeUndefined();
    expect(puts[0].body.bypass).toBeUndefined();
    expect(puts[0].body.commit_title).toBeUndefined();
    expect(puts[0].body.message).toBeUndefined();
  });

  it.each([['squash'], ['rebase']])('método %s en body exacto', async (method) => {
    const gh = fakeGH({
      'PUT repos/o/r/pulls/3/merge': { merged: true, sha: '3333333333333333333333333333333333333333', message: 'OK' },
    });
    const res = await mergePullRequest(plan, gh, { number: 3, method, headSha, logEvidence });
    expect(res.sha).toBe('3333333333333333333333333333333333333333');
    const put = calls.find((c) => c.method === 'PUT' && c.endpoint === 'repos/o/r/pulls/3/merge');
    expect(put.body.merge_method).toBe(method);
  });

  it('405 lee check-runs y reporte pendientes/fallidos por nombre/estado/conclusión', async () => {
    const err405 = new Error('gh: Method Not Allowed (HTTP 405)');
    err405.exitCode = 405;
    const gh = fakeGH({
      'PUT repos/o/r/pulls/3/merge': err405,
      'GET repos/o/r/commits/1111111111111111111111111111111111111111/check-runs?per_page=100': {
        check_runs: [
          { name: 'CI', status: 'completed', conclusion: 'failure' },
          { name: 'lint', status: 'in_progress', conclusion: null },
        ],
      },
    });
    let errMsg = '';
    try {
      await mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence });
      throw new Error('debería haber lanzado');
    } catch (e) {
      errMsg = String(e.message);
    }
    expect(errMsg).toMatch(/Merge abortado \(405\).*checks pendientes/);
    expect(errMsg).toContain('CI: completed / failure');
    expect(errMsg).toContain('lint: in_progress / sin conclusión');
    expect(errMsg).toContain('método merge no está habilitado en la rama base');
    const getCheck = calls.find((c) => c.method === 'GET' && c.endpoint.includes('/check-runs'));
    expect(getCheck).toBeDefined();
  });

  it('405 sin check-runs reportados', async () => {
    const err405 = new Error('HTTP 405');
    err405.exitCode = 405;
    const gh = fakeGH({
      'PUT repos/o/r/pulls/3/merge': err405,
      'GET repos/o/r/commits/1111111111111111111111111111111111111111/check-runs?per_page=100': { check_runs: [] },
    });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Sin check-runs reportados/);
  });

  it('405 y GET de check-runs falla → detalle del GET', async () => {
    const err405 = new Error('HTTP 405');
    err405.exitCode = 405;
    const errGet = new Error('no se pudo leer check-runs');
    const gh = fakeGH({
      'PUT repos/o/r/pulls/3/merge': err405,
      'GET repos/o/r/commits/1111111111111111111111111111111111111111/check-runs?per_page=100': errGet,
    });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/No se pudieron leer los check-runs/);
  });

  it('409 → mensaje de conflicto/head cambió', async () => {
    const err409 = new Error('gh: Conflict (HTTP 409)');
    err409.exitCode = 409;
    const gh = fakeGH({ 'PUT repos/o/r/pulls/3/merge': err409 });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Merge abortado \(409\)/);
  });

  it('404 → PR no encontrado', async () => {
    const err404 = new Error('gh: Not Found (HTTP 404)');
    err404.exitCode = 404;
    const gh = fakeGH({ 'PUT repos/o/r/pulls/3/merge': err404 });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Merge abortado \(404\)/);
  });

  it('merged!==true → error de respuesta inválida', async () => {
    const gh = fakeGH({ 'PUT repos/o/r/pulls/3/merge': { merged: false, sha: headSha } });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Respuesta inválida al mergear/);
  });

  it('sha no 40 hex → error de respuesta inválida', async () => {
    const gh = fakeGH({ 'PUT repos/o/r/pulls/3/merge': { merged: true, sha: 'corto' } });
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Respuesta inválida al mergear/);
  });

  it('método inválido lanza error', async () => {
    const gh = fakeGH({});
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'ff', headSha, logEvidence })).rejects.toThrow(/Método de merge inválido/);
  });

  it('headSha no 40 hex lanza error', async () => {
    const gh = fakeGH({});
    await expect(mergePullRequest(plan, gh, { number: 3, method: 'merge', headSha: 'no-sha', logEvidence })).rejects.toThrow(/SHA de head inválido/);
  });

  it('number inválido (0) lanza error sin llamar a gh', async () => {
    const gh = fakeGH({});
    await expect(mergePullRequest(plan, gh, { number: 0, method: 'merge', headSha, logEvidence })).rejects.toThrow(/Número de PR inválido para merge: 0\./);
    expect(calls).toHaveLength(0);
  });
});

describe('verifyMergedMain', () => {
  const plan = makePlan();
  const expectedSha = '2222222222222222222222222222222222222222';
  const logEvidence = () => {};

  it('acepta sha distinto al head y devuelve {endpoint, sha}', async () => {
    const headSha = '1111111111111111111111111111111111111111';
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: expectedSha }, ref: 'refs/heads/main' },
    });
    const res = await verifyMergedMain(plan, gh, { number: 3, expectedSha });
    expect(res).toEqual({ endpoint: 'repos/o/r/git/ref/heads/main', sha: expectedSha });
    expect(calls).toHaveLength(1);
  });

  it('rechaza mismatch entre main remoto y expectedSha', async () => {
    const gh = fakeGH({
      'GET repos/o/r/git/ref/heads/main': { object: { sha: '3333333333333333333333333333333333333333' }, ref: 'refs/heads/main' },
    });
    await expect(verifyMergedMain(plan, gh, { number: 3, expectedSha })).rejects.toThrow(/Verify-remote falló tras el merge/);
  });

  it('GET falla → error sin reintentar', async () => {
    const err = new Error('caída');
    err.exitCode = 500;
    const gh = fakeGH({ 'GET repos/o/r/git/ref/heads/main': err });
    await expect(verifyMergedMain(plan, gh, { number: 3, expectedSha })).rejects.toThrow(/No se pudo verificar main tras el merge/);
    expect(calls).toHaveLength(1);
  });

  it('respuesta sin object.sha válido → error', async () => {
    const gh = fakeGH({ 'GET repos/o/r/git/ref/heads/main': { object: {} } });
    await expect(verifyMergedMain(plan, gh, { number: 3, expectedSha })).rejects.toThrow(/sin object.sha válido/);
  });

  it('expectedSha no 40 hex lanza error', async () => {
    const gh = fakeGH({});
    await expect(verifyMergedMain(plan, gh, { number: 3, expectedSha: 'corto' })).rejects.toThrow(/SHA esperado inválido/);
  });
});
