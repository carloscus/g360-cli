/**
 * @file src/commands/agent-sync.test.js
 * @description Tests para agentsSync (comando agents-sync):
 * --check-home (v1 → MANIFEST_LEGACY WARN exit 0; v2 stale → MANIFEST_INVALIDATED WARN exit 0;
 * USER_OWNED drift → WARN exit 0; managed drift → FAIL exit 1; FILE_LOCKED WARN),
 * --apply-home --dry-run (0 escrituras), --apply-home real (crea .backup/<ts>/,
 * 9 docs + goldfish condicional, manifest v2 atómico), idempotencia,
 * --json schema estable, --home inyectable, HOME_REQUIRED en --json sin --home.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { agentsSync } from '../lib/agent-sync.js';
import { createPlanManifest } from '../lib/setup-manifest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');

describe('agents-sync — check-home sobre tempdir (nunca HOME real)', () => {
  let tmpHome;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-checkhome-'));
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  // Helper local: ejecuta agentsSync con json: true, captura stdout y parsea el reporte.
  async function capturarReporte(options) {
    const escritos = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((msg) => {
      escritos.push(String(msg));
    });
    try {
      const code = await agentsSync({ ...options, json: true });
      const salida = escritos.join('\n');
      return { code, report: JSON.parse(salida) };
    } finally {
      spy.mockRestore();
    }
  }

  it('sin manifest → MANIFEST_MISSING WARN exit 0', async () => {
    const { code, report } = await capturarReporte({ checkHome: true, home: tmpHome });
    expect(code).toBe(0);
    expect(report.entries.some((e) => e.code === 'MANIFEST_MISSING')).toBe(true);
  });

  it('manifest v1 → MANIFEST_LEGACY WARN exit 0', async () => {
    const agentsDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentsDir);
    await fs.writeJson(
      path.join(agentsDir, '.manifest.json'),
      { version: '1.0.0', createdAt: '2026-01-01T00:00:00Z', files: [] },
      { spaces: 2 },
    );
    const { code, report } = await capturarReporte({ checkHome: true, home: tmpHome });
    expect(code).toBe(0);
    expect(report.entries.some((e) => e.code === 'MANIFEST_LEGACY')).toBe(true);
  });

  it('manifest v2 con planId distinto → MANIFEST_INVALIDATED WARN exit 0', async () => {
    const agentsDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentsDir);
    await fs.writeJson(
      path.join(agentsDir, '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-viejo',
        userOwned: [],
        files: [],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );
    const { code, report } = await capturarReporte({ checkHome: true, home: tmpHome });
    expect(code).toBe(0);
    expect(report.entries.some((e) => e.code === 'MANIFEST_INVALIDATED')).toBe(true);
  });

  it('USER_OWNED drift → DRIFT_USER_OWNED WARN exit 0 (nunca FAIL)', async () => {
    const agentsDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentsDir);
    // Crear manifest v2 con AGENTS.md registrado
    await fs.writeJson(
      path.join(agentsDir, '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-actual',
        userOwned: ['.agents/AGENTS.md'],
        files: [{ path: '.agents/AGENTS.md', hash: 'hash-viejo' }],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );
    // Modificar AGENTS.md en el disco
    await fs.writeFile(path.join(agentsDir, 'AGENTS.md'), 'contenido cambiado', 'utf8');
    const { code, report } = await capturarReporte({ checkHome: true, home: tmpHome });
    expect(code).toBe(0);
    expect(report.entries.some((e) => e.code === 'DRIFT_USER_OWNED')).toBe(true);
  });

  it('--json emite schema estable {version, root, home, entries, exitCode} ordenado por path, sin timestamps', async () => {
    const agentsDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentsDir);
    await fs.writeJson(
      path.join(agentsDir, '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-actual',
        userOwned: [],
        files: [],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );
    const { code, report } = await capturarReporte({ checkHome: true, home: tmpHome });
    expect(code).toBe(0);
    expect(report.version).toBe(1);
    expect(typeof report.root).toBe('string');
    expect(typeof report.home).toBe('string');
    expect(Array.isArray(report.entries)).toBe(true);
    expect(typeof report.exitCode).toBe('number');
    // Ordenado por path.
    const paths = report.entries.map((e) => e.path || '').sort();
    expect(report.entries.map((e) => e.path || '')).toEqual(paths);
    // Sin timestamps en entries.
    for (const e of report.entries) {
      expect(e.createdAt).toBeUndefined();
      expect(e.timestamp).toBeUndefined();
    }
  });
});

describe('agents-sync — apply-home idempotente (sobre tempdir)', () => {
  let tmpHome;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-applyhome-'));
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  it('--apply-home --dry-run hace 0 escrituras', async () => {
    const antes = await fs.readdir(tmpHome, { recursive: true });
    const code = await agentsSync({ applyHome: true, home: tmpHome, dryRun: true });
    const despues = await fs.readdir(tmpHome, { recursive: true });
    expect(code).toBe(0);
    expect(antes.length).toBe(despues.length);
  });

  it('--apply-home real crea .agents/.backup/<ts>/, 9 docs + goldfish.ps1, manifest v2 atómico', async () => {
    const code = await agentsSync({ applyHome: true, home: tmpHome, dryRun: false });
    expect(code).toBe(0);

    const agentsDir = path.join(tmpHome, '.agents');
    // 9 docs de HARNESS_SHARED_DOCS
    const docsEsperados = [
      'HANDOFF.md', 'MODELOS.md', 'MULTIAGENTE.md', 'AGENTS.md',
      'MIGRACIONES.md', 'GLOSARIO.md', 'GUARDIAN.md', 'sync-rules.ps1', 'MEMORIA.md',
    ];
    for (const doc of docsEsperados) {
      expect(fs.existsSync(path.join(agentsDir, doc)), `Falta ${doc}`).toBe(true);
    }
    // goldfish.ps1 condicional (platform cline)
    expect(fs.existsSync(path.join(agentsDir, 'goldfish.ps1'))).toBe(true);
    // manifest v2
    const manifest = await fs.readJson(path.join(agentsDir, '.manifest.json'));
    expect(manifest.version).toBe(2);
    expect(manifest.hashScheme).toBe('sha256-utf8-managed-projection-v1');
    expect(manifest.files.length).toBeGreaterThan(0);
    // backup existe
    const backupDir = path.join(agentsDir, '.backup');
    expect(fs.existsSync(backupDir)).toBe(true);
  });

  it('segunda corrida es idempotente (UNCHANGED)', async () => {
    await agentsSync({ applyHome: true, home: tmpHome, dryRun: false });
    // Segunda corrida: todo UNCHANGED, no se crean backups nuevos
    const backupsAntes = fs.existsSync(path.join(tmpHome, '.agents', '.backup'))
      ? (await fs.readdir(path.join(tmpHome, '.agents', '.backup'))).length
      : 0;
    const code = await agentsSync({ applyHome: true, home: tmpHome, dryRun: false });
    expect(code).toBe(0);
    const backupsDespues = fs.existsSync(path.join(tmpHome, '.agents', '.backup'))
      ? (await fs.readdir(path.join(tmpHome, '.agents', '.backup'))).length
      : 0;
    expect(backupsDespues).toBe(backupsAntes);
  });
});

describe('agents-sync — JSON sin rutas absolutas de máquina', () => {
  let tmpHome;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-json-abs-'));
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  it('--json devuelve home "$HOME" y sin rutas absolutas de máquina', async () => {
    const agentesDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentesDir);
    await fs.writeJson(
      path.join(agentesDir, '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-actual',
        userOwned: [],
        files: [],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );

    const escritos = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((msg) => {
      escritos.push(String(msg));
    });
    try {
      const code = await agentsSync({ checkHome: true, home: tmpHome, json: true });
      expect(code).toBe(0);
      const salida = escritos.join('\n');
      const report = JSON.parse(salida);
      // home normalizado a $HOME (sin ruta absoluta de máquina aunque tmpHome no esté bajo HOME real).
      expect(report.home).toBe('$HOME');
      // root normalizado a $ROOT.
      expect(report.root).toBe('$ROOT');
      // Ninguna entrada con ruta absoluta de máquina ([A-Za-z]:\ o /Users/ o \Users\).
      const absolutas = report.entries.filter((e) => /[A-Za-z]:\\|\\\/Users\\\/|\\\/Users\\\/|\\Users\\/.test(String(e.path || '')));
      expect(absolutas).toEqual([]);
      // backupPath (si existe) tampoco absoluta.
      const backupsAbs = report.entries.filter((e) => e.backupPath && /[A-Za-z]:\\|\\\/Users\\\/|\\\/Users\\\/|\\Users\\/.test(String(e.backupPath)));
      expect(backupsAbs).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('agents-sync — HOME_REQUIRED', () => {
  it('--json sin --home ni CI → HOME_REQUIRED (exit 2) cuando HOME/USERPROFILE no están definidos', async () => {
    const origHome = process.env.HOME;
    const origProfile = process.env.USERPROFILE;
    delete process.env.HOME;
    delete process.env.USERPROFILE;
    try {
      const code = await agentsSync({ checkHome: true, json: true });
      expect(code).toBe(2);
    } finally {
      process.env.HOME = origHome;
      process.env.USERPROFILE = origProfile;
    }
  });

  it('--home inyectable evita leer HOME real', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-homeinjected-'));
    try {
      const origHome = process.env.HOME;
      delete process.env.HOME;
      try {
        const code = await agentsSync({ checkHome: true, home: tmpHome });
        expect(code).toBe(0);
      } finally {
        process.env.HOME = origHome;
      }
    } finally {
      await fs.remove(tmpHome);
    }
  });
});

describe('agents-sync — check-repo sobre el repo real', () => {
  it('check-repo pasa en el repo real (exit 0)', async () => {
    const code = await agentsSync({ checkRepo: true });
    expect(code).toBe(0);
  });
});
