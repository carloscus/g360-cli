/**
 * @file src/lib/setup-manifest.test.js
 * @description Tests del manifiesto de integridad v2 (plan-based)
 * (createPlanManifest / verifyManifest / SKIP_* / USER_OWNED_FILES)
 * sobre un home temporal aislado.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import {
  createPlanManifest,
  verifyManifest,
  SKIP_DIRS,
  SKIP_FILES,
  SKIP_EXTENSIONS,
  USER_OWNED_FILES,
  defaultBaseDir,
} from './setup-manifest.js';

let home;

async function fixture(relPath, content) {
  const absolute = path.join(home, relPath);
  await fs.ensureDir(path.dirname(absolute));
  await fs.writeFile(absolute, content);
  return absolute;
}

describe('setup-manifest — constantes de skip', () => {
  it('SKIP_DIRS contiene .backup, node_modules, __pycache__', () => {
    expect(SKIP_DIRS.has('.backup')).toBe(true);
    expect(SKIP_DIRS.has('node_modules')).toBe(true);
    expect(SKIP_DIRS.has('__pycache__')).toBe(true);
  });

  it('SKIP_FILES contiene .manifest.json', () => {
    expect(SKIP_FILES.has('.manifest.json')).toBe(true);
  });

  it('SKIP_EXTENSIONS contiene .bak', () => {
    expect(SKIP_EXTENSIONS.has('.bak')).toBe(true);
  });

  it('USER_OWNED_FILES son las 3 rutas por archivo (nunca por root)', () => {
    expect(USER_OWNED_FILES).toContain('.agents/AGENTS.md');
    expect(USER_OWNED_FILES).toContain('.config/opencode/opencode.json');
    expect(USER_OWNED_FILES).toContain('.config/kilo/kilo.jsonc');
    expect(USER_OWNED_FILES.length).toBe(3);
  });
});

describe('setup-manifest — createPlanManifest / verifyManifest v2', () => {
  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-manifest-v2-'));
  });

  afterEach(async () => {
    await fs.remove(home);
  });

  it('createPlanManifest escribe .agents/.manifest.json v2 con planId y hashScheme', async () => {
    await fixture('.agents/HANDOFF.md', '# handoff');
    await fixture('.config/opencode/opencode.json', '{"agents":{}}');

    const plan = {
      planId: 'plan-prueba-1',
      baseDir: home,
    };
    const { path: manifestPath, manifest } = await createPlanManifest(home, plan);

    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(manifest.version).toBe(2);
    expect(manifest.hashScheme).toBe('sha256-utf8-managed-projection-v1');
    expect(manifest.planId).toBe('plan-prueba-1');
    expect(Array.isArray(manifest.userOwned)).toBe(true);
    expect(Array.isArray(manifest.files)).toBe(true);
    expect(manifest.files.length).toBe(2);

    const byPath = Object.fromEntries(manifest.files.map((f) => [f.path, f.hash]));
    expect(byPath['.agents/HANDOFF.md']).toBe(
      crypto.createHash('sha256').update('# handoff').digest('hex')
    );
    expect(byPath['.config/opencode/opencode.json']).toBeTruthy();
  });

  it('verifica v2 válido cuando nada cambió', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    const plan = { planId: 'plan-x', baseDir: home };
    await createPlanManifest(home, plan);

    const result = await verifyManifest(home, { expectedPlanId: 'plan-x' });
    expect(result.valid).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(result.missing).toBe(false);
    expect(result.fileCount).toBe(1);
  });

  it('detecta archivos modificados (drift managed)', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    await fixture('.config/kilo/kilo.jsonc', 'a');
    const plan = { planId: 'plan-y', baseDir: home };
    await createPlanManifest(home, plan);

    await fs.writeFile(path.join(home, '.agents', 'HANDOFF.md'), 'PROMPT ALTERADO');

    const result = await verifyManifest(home, { expectedPlanId: 'plan-y' });
    expect(result.valid).toBe(false);
    expect(result.mismatches).toEqual(['.agents/HANDOFF.md']);
  });

  it('detecta archivos borrados y nuevos respecto del manifest', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    await fixture('.agents/AGENTS.md', 'y');
    const plan = { planId: 'plan-z', baseDir: home };
    await createPlanManifest(home, plan);

    await fs.remove(path.join(home, '.agents', 'HANDOFF.md'));
    await fixture('.config/opencode/agents/nuevo.md', 'z');

    const result = await verifyManifest(home, { expectedPlanId: 'plan-z' });
    expect(result.valid).toBe(false);
    expect(result.mismatches).toEqual([
      '.agents/HANDOFF.md',
      '.config/opencode/agents/nuevo.md',
    ]);
  });

  it('reporta missing cuando no hay manifest', async () => {
    const result = await verifyManifest(home);
    expect(result.valid).toBe(false);
    expect(result.missing).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(result.fileCount).toBe(0);
  });

  it('MANIFEST_LEGACY WARN para v1 pero re-verifica bytes crudos (nunca skip)', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    // Crear manifest v1 (sin version:2 ni hashScheme)
    await fs.writeJson(
      path.join(home, '.agents', '.manifest.json'),
      { version: '1.0.0', createdAt: '2026-01-01T00:00:00Z', files: [{ path: '.agents/HANDOFF.md', hash: 'hash-antiguo' }] },
      { spaces: 2 },
    );

    const result = await verifyManifest(home);
    // v1 → re-verifica bytes crudos; como el hash no coincide, hay mismatch
    expect(result.valid).toBe(false);
    // Hay advertencia de legacy
    expect(result.warnings.some((w) => w.includes('MANIFEST_LEGACY'))).toBe(true);
  });

  it('MANIFEST_INVALIDATED WARN para v2 con planId distinto', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    await fs.writeJson(
      path.join(home, '.agents', '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-viejo',
        userOwned: [],
        files: [{ path: '.agents/HANDOFF.md', hash: crypto.createHash('sha256').update('x').digest('hex') }],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );

    const result = await verifyManifest(home, { expectedPlanId: 'plan-nuevo' });
    expect(result.valid).toBe(true); // bytes coinciden, pero planId difiere
    expect(result.warnings.some((w) => w.includes('MANIFEST_INVALIDATED'))).toBe(true);
  });

  it('DRIFT_USER_OWNED WARN para USER_OWNED, nunca FAIL', async () => {
    await fixture('.agents/AGENTS.md', 'contenido usuario');
    await fs.writeJson(
      path.join(home, '.agents', '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-u',
        userOwned: ['.agents/AGENTS.md'],
        files: [{ path: '.agents/AGENTS.md', hash: 'hash-diferente' }],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );

    const result = await verifyManifest(home, { expectedPlanId: 'plan-u' });
    // Solo drift de USER_OWNED: valid=true (nunca FAIL), solo WARN.
    expect(result.valid).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(result.userOwnedMismatches).toEqual(['.agents/AGENTS.md']);
    expect(result.warnings.some((w) => w.includes('DRIFT_USER_OWNED'))).toBe(true);
  });

  it('drift managed → valid=false incluso si también hay USER_OWNED', async () => {
    await fixture('.agents/HANDOFF.md', 'x');
    await fixture('.agents/AGENTS.md', 'contenido usuario');
    await fs.writeJson(
      path.join(home, '.agents', '.manifest.json'),
      {
        version: 2,
        hashScheme: 'sha256-utf8-managed-projection-v1',
        planId: 'plan-u',
        userOwned: ['.agents/AGENTS.md'],
        files: [
          { path: '.agents/HANDOFF.md', hash: 'hash-viejo' },
          { path: '.agents/AGENTS.md', hash: 'hash-diferente' },
        ],
        createdAt: '2026-01-01T00:00:00Z',
      },
      { spaces: 2 },
    );

    const result = await verifyManifest(home, { expectedPlanId: 'plan-u' });
    expect(result.valid).toBe(false);
    expect(result.mismatches).toEqual(['.agents/HANDOFF.md']);
    expect(result.userOwnedMismatches).toEqual(['.agents/AGENTS.md']);
    expect(result.warnings.some((w) => w.includes('DRIFT_USER_OWNED'))).toBe(true);
  });

  it('defaultBaseDir lee HOME/USERPROFILE', () => {
    const origHome = process.env.HOME;
    process.env.HOME = 'C:\\Users\\test';
    expect(defaultBaseDir()).toBe('C:\\Users\\test');
    process.env.HOME = origHome;
  });
});
