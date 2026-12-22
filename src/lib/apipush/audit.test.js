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

const MEGABYTE = 1024 * 1024;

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

  describe('rotación (Q-025a)', () => {
    it('no rotas si no supera tope ni 7d', () => {
      const file = path.join(tmp, 'push-api-audit.jsonl');
      appendAuditLog(file, { n: 1 });
      const contenido = fs.readFileSync(file, 'utf8');
      expect(contenido).toContain('"n":1');
      expect(fs.readdirSync(path.dirname(file)).length).toBe(1); // solo el activo
    });

    it('rotación conserva la línea nueva y crea hermano con patrón exacto', () => {
      const dir = path.join(tmp, 'rot');
      fs.ensureDirSync(dir);
      const file = path.join(dir, 'push-api-audit.jsonl');
      // activo de 19MB + línea de 2MB => 21MB > 20MB => rota
      fs.writeFileSync(file, Buffer.alloc(19 * MEGABYTE, 0));
      const lineaLarga = 'x'.repeat(2 * MEGABYTE);
      appendAuditLog(file, { linea: lineaLarga });
      const activo = fs.readFileSync(file, 'utf8');
      expect(activo).toContain('"linea"');
      const rotados = fs.readdirSync(dir).filter((f) => f !== 'push-api-audit.jsonl');
      expect(rotados.length).toBe(1);
      expect(rotados[0]).toMatch(/^push-api-audit-\d+-\d+-[a-z0-9]+\.jsonl$/);
    });

    it('fallo de lock/rotación => apende igual sin lanzar (F-02)', () => {
      const dir = path.join(tmp, 'rot2');
      fs.ensureDirSync(dir);
      const file = path.join(dir, 'push-api-audit.jsonl');
      const lockFile = `${file}.lock`;
      fs.writeFileSync(lockFile, 'locked');
      // no debe lanzar, debe apender igual
      expect(() => appendAuditLog(file, { n: 1 }, { lockTimeoutMs: 30 })).not.toThrow();
      const contenido = fs.readFileSync(file, 'utf8');
      expect(contenido).toContain('"n":1');
    });

    it('N-04 rama línea>tope también rechaza activo symlink', () => {
      const dir = path.join(tmp, 'n04');
      fs.ensureDirSync(dir);
      const destino = path.join(dir, 'destino.txt');
      fs.writeFileSync(destino, 'contenido destino\n');
      const file = path.join(dir, 'push-api-audit.jsonl');
      fs.symlinkSync(destino, file); // activo es symlink
      // tope ínfimo => la línea supera el tope => entra la rama que antes saltaba el guard
      expect(() => appendAuditLog(file, { n: 1 }, { maxBytes: 1 })).toThrow();
      expect(fs.readFileSync(destino, 'utf8')).toBe('contenido destino\n'); // destino no recibió la línea
    });
  });
});
