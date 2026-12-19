/**
 * @file src/lib/apipush/pr.test.js
 * @description Tests de ensurePr con `gh` fake (DI): sin red.
 * Cubre: 422 PR ya existe, PR existente, búsqueda por head:base.
 */

import { describe, it, expect } from 'vitest';
import { ensurePr } from './pr.js';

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
