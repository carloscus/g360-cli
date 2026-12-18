/**
 * @file src/lib/apipush/gh-shell.test.js
 * @description Tests para el wrapper de `gh` (sin red, sin `gh` real).
 */

import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { redactToken } from './gh-shell.js';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(),
}));

import { execFileSync } from 'node:child_process';
import { ghApi } from './gh-shell.js';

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
});
