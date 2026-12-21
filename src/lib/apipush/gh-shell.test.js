/**
 * @file src/lib/apipush/gh-shell.test.js
 * @description Tests para el wrapper de `gh` (sin red, sin `gh` real).
 */

import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { redactToken, createGhApi } from './gh-shell.js';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(),
}));

import { execFileSync } from 'node:child_process';
import { ghApi } from './gh-shell.js';

// ---- Helpers para los tests de reintentos (sin red, exec/sleep/random falsos) ----

function httpError(status, msg = `gh: error (HTTP ${status})`) {
  const e = new Error(msg);
  e.status = status;
  e.stderr = msg;
  return e;
}

function networkError(code) {
  const e = new Error(`network ${code}`);
  e.code = code;
  return e;
}

function fakeExec(responses) {
  let calls = 0;
  const exec = (..._args) => {
    calls += 1;
    const resp = responses[calls - 1];
    if (resp instanceof Error) throw resp;
    return resp;
  };
  exec.calls = () => calls;
  return exec;
}

describe('gh-shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('redactToken', () => {
    it('redacta prefijos de token pero no SHAs de 40 hex', () => {
      const sha = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
      const out = redactToken(`token ghp_1234567890abcdef y sha ${sha} y github_pat_xyz`);
      expect(out).not.toContain('ghp_');
      expect(out).not.toContain('github_pat_');
      expect(out).toContain(sha);
      expect(out).toContain('***REDACTED***');
    });

    it.each([
      ['Authorization: Bearer ghp_1234567890abcdef', 'ghp_1234567890abcdef'],
      ['Bearer abcdefghijklmnopqrst', 'abcdefghijklmnopqrst'],
      ['token xyz123456789012345678', 'xyz123456789012345678'],
    ])('redacta el token tras %s', (input, token) => {
      const out = redactToken(input);
      expect(out).not.toContain(token);
      expect(out).toContain('***REDACTED***');
    });
  });

  describe('ghApi', () => {
    it('llama a gh api con método y endpoint, escribe body en archivo temporal y lo borra', () => {
      execFileSync.mockReturnValue('{"object":{"sha":"abc"}}');
      const res = ghApi('repos/o/r/git/commits', 'POST', { message: 'x' });
      const inputArg = execFileSync.mock.calls[0][1];
      const tmpFile = inputArg.find((a) => typeof a === 'string' && a.includes('g360-push-api-body'));
      expect(execFileSync).toHaveBeenCalledWith('gh', [
        'api', 'repos/o/r/git/commits', '--method', 'POST',
        '-H', 'Accept: application/vnd.github+json',
        '-H', 'Content-Type: application/json', '--input', expect.any(String),
      ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      expect(res).toEqual({ object: { sha: 'abc' } });
      expect(tmpFile).toBeDefined();
      expect(fs.existsSync(tmpFile)).toBe(false);
    });

    it('devuelve null para stdout vacío', () => {
      execFileSync.mockReturnValue('');
      expect(ghApi('repos/o/r/git/ref/heads/main', 'GET')).toBeNull();
    });

    it('redacta token en el mensaje de error y agrega exitCode', () => {
      const e = new Error('boom ghp_123456');
      e.status = 422;
      e.stderr = 'remote error ghp_999';
      execFileSync.mockImplementation(() => { throw e; });
      try {
        ghApi('repos/o/r/git/refs', 'POST', {});
        expect(false).toBe(true);
      } catch (thrown) {
        expect(thrown.exitCode).toBe(422);
        expect(thrown.message).not.toContain('ghp_');
        expect(thrown.message).toContain('***REDACTED***');
        expect(thrown.message).toContain('remote error');
        expect(thrown.message).not.toContain('ghp_999');
      }
    });
  });

  describe('ghApi con createGhApi (retry/backoff)', () => {
    it('retry GET 429 hasta 3 intentos: 3 llamadas, sleeps [250, 500], resultado OK', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(429), httpError(429), '{"ok":true}']);
      const api = createGhApi({ exec, sleep, random: () => 0.5 });
      const res = api('repos/o/r/git/ref/heads/main', 'GET');
      expect(res).toEqual({ ok: true });
      expect(exec.calls()).toBe(3);
      expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
    });

    it('retry GET 5xx (HTTP 503) hasta 3 intentos', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(503), httpError(503), '{"ok":true}']);
      const api = createGhApi({ exec, sleep, random: () => 0.5 });
      const res = api('repos/o/r/git/ref/heads/main', 'GET');
      expect(res).toEqual({ ok: true });
      expect(exec.calls()).toBe(3);
      expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
    });

    it('retry error de red (ECONNRESET) en GET y en POST repos/.../git/blobs', () => {
      // GET con ECONNRESET.
      {
        const sleep = vi.fn();
        const exec = fakeExec([networkError('ECONNRESET'), networkError('ECONNRESET'), '{"ok":true}']);
        const api = createGhApi({ exec, sleep, random: () => 0.5 });
        const res = api('repos/o/r/git/ref/heads/main', 'GET');
        expect(res).toEqual({ ok: true });
        expect(exec.calls()).toBe(3);
        expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
      }
      // POST blobs con ECONNRESET.
      {
        const sleep = vi.fn();
        const exec = fakeExec([networkError('ECONNRESET'), networkError('ECONNRESET'), '{"sha":"abc"}']);
        const api = createGhApi({ exec, sleep, random: () => 0.5 });
        const res = api('repos/o/r/git/blobs', 'POST', { content: 'abc' });
        expect(res).toEqual({ sha: 'abc' });
        expect(exec.calls()).toBe(3);
      }
    });

    it.each([
      ['HTTP 404 no reintenta (GET)', httpError(404), 'GET', 'repos/o/r/git/ref/heads/main'],
      ['HTTP 422 no reintenta (POST)', httpError(422), 'POST', 'repos/o/r/git/refs'],
      ['HTTP 400 con stderr tipo red NO reintenta (GET)', (() => { const e = httpError(400, 'gh: Bad Request (HTTP 400)'); e.stderr = 'gh: Bad Request (HTTP 400) — connection reset'; return e; })(), 'GET', 'repos/o/r/git/ref/heads/main'],
    ])('%s: 1 intento y conserva exitCode/stderr', (_label, err, method, endpoint) => {
      const sleep = vi.fn();
      const exec = fakeExec([err]);
      const api = createGhApi({ exec, sleep });
      try {
        api(endpoint, method);
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(thrown.exitCode).toBe(err.status);
        expect(thrown.message).toContain(`HTTP ${err.status}`);
      }
    });

    it('POST repos/.../git/refs con HTTP 500 NO reintenta (1 intento)', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(500)]);
      const api = createGhApi({ exec, sleep });
      try {
        api('repos/o/r/git/refs', 'POST', { ref: 'refs/heads/main', sha: 'aaa' });
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(thrown.exitCode).toBe(500);
      }
    });

    it('PATCH repos/.../git/refs/heads/main no reintenta (1 intento)', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(500)]);
      const api = createGhApi({ exec, sleep });
      try {
        api('repos/o/r/git/refs/heads/main', 'PATCH', { sha: 'aaa', force: false });
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(thrown.exitCode).toBe(500);
      }
    });

    it('POST repos/.../pulls no reintenta (1 intento)', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(500)]);
      const api = createGhApi({ exec, sleep });
      try {
        api('repos/o/r/pulls', 'POST', { title: 't', head: 'h', base: 'main' });
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(thrown.exitCode).toBe(500);
      }
    });

    it('PUT repos/.../pulls/{n}/merge no reintenta (1 intento, sleep no llamado)', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(500)]);
      const api = createGhApi({ exec, sleep });
      try {
        api('repos/o/r/pulls/3/merge', 'PUT', { sha: 'aaa', merge_method: 'merge' });
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(thrown.exitCode).toBe(500);
      }
    });

    it('error final tras 3 fallos incluye método, endpoint, intentos y mensaje original; token redactado', () => {
      const sleep = vi.fn();
      const exec = fakeExec([httpError(429, 'gh: rate limited ghp_123456'), httpError(429), httpError(429)]);
      const api = createGhApi({ exec, sleep, random: () => 0.5 });
      try {
        api('repos/o/r/git/ref/heads/main', 'GET');
        expect(false).toBe(true);
      } catch (thrown) {
        expect(exec.calls()).toBe(3);
        expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
        expect(thrown.exitCode).toBe(429);
        expect(thrown.message).toContain('GET repos/o/r/git/ref/heads/main');
        expect(thrown.message).toContain('tras 3 intentos');
        expect(thrown.message).toContain('rate limited');
        expect(thrown.message).toContain('reintentable');
        expect(thrown.message).not.toContain('ghp_');
        expect(thrown.message).toContain('***REDACTED***');
        expect(thrown.stderr).toBeDefined();
      }
    });
  });
});
