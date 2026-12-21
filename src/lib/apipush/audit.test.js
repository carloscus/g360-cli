/**
 * @file src/lib/apipush/audit.test.js
 * @description Tests del audit log JSONL: resolveAuditFile y appendAuditLog.
 * Sin red, sin `gh` real. Usa fs.mkdtemp para no tocar el home real.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { resolveAuditFile, appendAuditLog } from './audit.js';

describe('audit log JSONL', () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-audit-test-'));
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  it('appendAuditLog crea el directorio y escribe una línea JSON válida redacting tokens', () => {
    const file = path.join(tmp, 'sub', 'push-api-audit.jsonl');
    const entry = {
      ts: '2026-01-01T00:00:00.000Z',
      actor: 'user',
      noVerifyReason: 'ghp_1234567890abcdef',
    };
    appendAuditLog(file, entry);
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.noVerifyReason).toBe('***REDACTED***');
  });

  it('dos appends producen dos líneas', () => {
    const file = path.join(tmp, 'a.jsonl');
    appendAuditLog(file, { a: 1 });
    appendAuditLog(file, { b: 2 });
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    expect(lines.length).toBe(2);
    expect(JSON.parse(lines[0]).a).toBe(1);
    expect(JSON.parse(lines[1]).b).toBe(2);
  });

  it('resolveAuditFile() default termina en .g360/logs/push-api-audit.jsonl bajo homedir', () => {
    const spy = vi.spyOn(os, 'homedir').mockReturnValue(tmp);
    try {
      const file = resolveAuditFile();
      expect(file).toBe(path.join(tmp, '.g360', 'logs', 'push-api-audit.jsonl'));
    } finally {
      spy.mockRestore();
    }
  });

  it('override absoluto se respeta tal cual', () => {
    const abs = path.join(tmp, 'abs.jsonl');
    expect(resolveAuditFile(abs)).toBe(path.resolve(abs));
  });

  it('relativo se resuelve contra process.cwd()', () => {
    const cwd = process.cwd();
    const rel = 'logs/audit.jsonl';
    expect(resolveAuditFile(rel)).toBe(path.resolve(cwd, rel));
  });
});
