/**
 * @file src/lib/contracts-ecosystem.test.js
 * @description Tests unitarios del core puro del modo ecosistema
 * (src/lib/contracts-ecosystem.js): checkContractsEcosystem y loadCatalog.
 * Directorios temporales reales con fs.mkdtemp / fs.remove. Sin vi.mock('fs').
 * Pureza: verifica que no escribe a stdout/stderr.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { checkContractsEcosystem, loadCatalog } from './contracts-ecosystem.js';

describe('contracts-ecosystem loadCatalog', () => {
  it('devuelve un objeto con repos (fallback {repos:{}} si no hay asset)', () => {
    const catalog = loadCatalog();
    expect(typeof catalog).toBe('object');
    expect(catalog).toHaveProperty('repos');
    expect(typeof catalog.repos).toBe('object');
  });
});

describe('contracts-ecosystem checkContractsEcosystem', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ecosys-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function writeJson(dir, rel, content) {
    const full = path.join(dir, rel);
    fs.mkdirpSync(path.dirname(full));
    fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return full;
  }

  async function run({ root, cwd = root, strict = false, catalog = { repos: {} } }) {
    const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      return await checkContractsEcosystem({ root, cwd, strict, catalog, fs });
    } finally {
      outSpy.mockRestore();
      errSpy.mockRestore();
      expect(outSpy).not.toHaveBeenCalled();
      expect(errSpy).not.toHaveBeenCalled();
    }
  }

  it('payload exitoso campo a campo (ecosystem relativa a cwd)', async () => {
    const root = path.join(tmpDir, 'eco');
    const proj = path.join(root, 'projects', 'g360-ventas-db');
    fs.mkdirpSync(path.join(proj, 'contracts'));
    writeJson(path.join(proj, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta', kind: 'json',
      schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      samples: ['ventas-row.sample.json'], producers: ['g360-ventas-db'], consumers: [],
      dataVersionPointer: '/metadata/contract_version', status: 'active',
    });
    fs.writeFileSync(path.join(proj, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1', metadata: { contract_version: '5.0.0' } }), 'utf8');

    const { payload, exitCode } = await run({ root });
    expect(exitCode).toBe(0);
    // Orden de claves actual (DEC-37/orden de contracts.js).
    expect(Object.keys(payload)).toEqual(['schemaVersion', 'exitCode', 'ecosystem', 'contracts', 'findings', 'summary']);
    expect(payload.schemaVersion).toBe('1.0.0');
    expect(payload.exitCode).toBe(0);
    expect(payload.ecosystem).toBe('.'); // cwd == root
    expect(Array.isArray(payload.contracts)).toBe(true);
    expect(payload.contracts.some((c) => c.id === 'ventas-row' && c.repo === 'g360-ventas-db')).toBe(true);
    expect(payload.summary).toHaveProperty('contracts');
    expect(payload.summary).toHaveProperty('critical');
    expect(payload.summary).toHaveProperty('important');
    expect(payload.summary).toHaveProperty('minor');
  });

  it('ecosystem relativa cuando cwd != root', async () => {
    const root = path.join(tmpDir, 'sub', 'eco');
    const proj = path.join(root, 'projects', 'g360-ventas-db');
    fs.mkdirpSync(path.join(proj, 'contracts'));
    writeJson(path.join(proj, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta', kind: 'json',
      schema: { type: 'object' }, samples: [], producers: ['g360-ventas-db'], consumers: [], status: 'active',
    });

    const { payload } = await run({ root, cwd: path.join(tmpDir, 'sub') });
    expect(payload.ecosystem).toBe('eco');
  });

  it('raiz inexistente -> exit 2 payload de error con ecosystem antes de error', async () => {
    const root = path.join(tmpDir, 'no-existe');
    const { payload, exitCode } = await run({ root });
    expect(exitCode).toBe(2);
    expect(Object.keys(payload)).toEqual(['schemaVersion', 'exitCode', 'ecosystem', 'error', 'contracts', 'findings', 'summary']);
    expect(payload.ecosystem).toBe('.'); // cwd == root por defecto en run()
    expect(payload.error).toBe('raiz de ecosistema inexistente');
    expect(payload.contracts).toEqual([]);
    expect(payload.findings).toEqual([]);
    expect(payload.summary).toEqual({ contracts: 0, critical: 0, important: 0, minor: 0 });
  });

  it('NO_CONTRACTS sin contratos JSON -> finding importante, exit 0', async () => {
    const root = path.join(tmpDir, 'eco');
    const proj = path.join(root, 'projects', 'solo-consumidor');
    fs.mkdirpSync(path.join(proj, 'contracts')); // vacia, no cuenta (DEC-25)
    const { payload, exitCode } = await run({ root });
    expect(exitCode).toBe(0);
    expect(payload.findings.some((f) => f.code === 'NO_CONTRACTS')).toBe(true);
    expect(payload.findings.some((f) => f.severity === 'important')).toBe(true);
    expect(payload.summary.contracts).toBe(0);
  });

  it('consumerRepo con nombre invalido (.. / .) -> REPO_INVALID, sin lectura fuera', async () => {
    const root = path.join(tmpDir, 'eco');
    const proj = path.join(root, 'projects', 'productor');
    fs.mkdirpSync(path.join(proj, 'contracts'));
    // Contrato 1.1.0 que declara un consumer con nombre invalido.
    writeJson(path.join(proj, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.1.0', id: 'ventas-row', version: '1.2.0', title: 'V', kind: 'json',
      producers: ['productor'],
      fields: { id: { pointer: '/id', required: true } },
      producerRef: { repo: 'productor', path: 'data/a.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/ai.json', sha256: '0'.repeat(64) } },
      artifactRef: { path: 'data/a.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
      consumers: [{ repo: '..', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
    });
    const { payload } = await run({ root });
    const invalidos = payload.findings.filter((f) => f.code === 'REPO_INVALID');
    expect(invalidos.length).toBeGreaterThan(0);
    expect(invalidos.some((f) => f.contract === 'ventas-row')).toBe(true);
    // No debe haber hallazgos que impliquen lectura de padre (sin crash).
    expect(payload.exitCode).toBeDefined();
  });

  it('usage-index symlink -> USAGE_INDEX_INVALID sin crash', async () => {
    const root = path.join(tmpDir, 'eco');
    const prod = path.join(root, 'projects', 'productor');
    const cons = path.join(root, 'projects', 'consumidor');
    fs.mkdirpSync(path.join(prod, 'contracts'));
    fs.mkdirpSync(path.join(cons, 'contracts'));
    writeJson(path.join(prod, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.1.0', id: 'ventas-row', version: '1.2.0', title: 'V', kind: 'json',
      producers: ['productor'],
      fields: { id: { pointer: '/id', required: true } },
      producerRef: { repo: 'productor', path: 'data/a.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/ai.json', sha256: '0'.repeat(64) } },
      artifactRef: { path: 'data/a.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
      consumers: [{ repo: 'consumidor', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
    });
    // usage-index.json como symlink a un archivo dentro del mkdtemp (se limpia con afterEach).
    const target = path.join(tmpDir, 'usage-target.json');
    fs.writeFileSync(target, '{}', 'utf8');
    const usageLink = path.join(cons, 'contracts', 'usage-index.json');
    let linkCreado = false;
    try { fs.symlinkSync(path.relative(path.join(cons, 'contracts'), target), usageLink); linkCreado = true; } catch { /* symlinks no soportados en el entorno */ }
    const { payload } = await run({ root });
    if (linkCreado) {
      expect(payload.findings.some((f) => f.code === 'USAGE_INDEX_INVALID')).toBe(true);
    } else {
      expect(Array.isArray(payload.findings)).toBe(true);
    }
  });

  it('usage-index JSON corrupto -> USAGE_INDEX_INVALID sin crash', async () => {
    const root = path.join(tmpDir, 'eco');
    const prod = path.join(root, 'projects', 'productor');
    const cons = path.join(root, 'projects', 'consumidor');
    fs.mkdirpSync(path.join(prod, 'contracts'));
    fs.mkdirpSync(path.join(cons, 'contracts'));
    writeJson(path.join(prod, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.1.0', id: 'ventas-row', version: '1.2.0', title: 'V', kind: 'json',
      producers: ['productor'],
      fields: { id: { pointer: '/id', required: true } },
      producerRef: { repo: 'productor', path: 'data/a.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/ai.json', sha256: '0'.repeat(64) } },
      artifactRef: { path: 'data/a.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
      consumers: [{ repo: 'consumidor', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
    });
    fs.writeFileSync(path.join(cons, 'contracts', 'usage-index.json'), '{ no es json', 'utf8');
    const { payload } = await run({ root });
    expect(payload.findings.some((f) => f.code === 'USAGE_INDEX_INVALID')).toBe(true);
  });

  it('pureza: no escribe stdout ni stderr', async () => {
    const root = path.join(tmpDir, 'eco');
    const proj = path.join(root, 'projects', 'g360-ventas-db');
    fs.mkdirpSync(path.join(proj, 'contracts'));
    writeJson(path.join(proj, 'contracts'), 'ventas-row.json', {
      schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta', kind: 'json',
      schema: { type: 'object' }, samples: [], producers: ['g360-ventas-db'], consumers: [], status: 'active',
    });
    await run({ root });
  });

  describe('schema 1.1.0 patron de repo', () => {
    it('rechaza producers[0]=".." en 1.1.0 (META_SCHEMA critical)', async () => {
      const root = path.join(tmpDir, 'eco');
      const proj = path.join(root, 'projects', 'productor');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      writeJson(path.join(proj, 'contracts'), 'malo.json', {
        schemaVersion: '1.1.0', id: 'malo', version: '1.0.0', title: 'M', kind: 'json',
        producers: ['..'],
        fields: { id: { pointer: '/id', required: true } },
        producerRef: { repo: 'productor', path: 'data/a.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/ai.json', sha256: '0'.repeat(64) } },
        artifactRef: { path: 'data/a.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
        consumers: [],
      });
      const { payload, exitCode } = await run({ root });
      expect(exitCode).toBe(1);
      expect(payload.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('rechaza consumers[].repo=".foo" en 1.1.0 (META_SCHEMA critical)', async () => {
      const root = path.join(tmpDir, 'eco');
      const proj = path.join(root, 'projects', 'productor');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      writeJson(path.join(proj, 'contracts'), 'malo.json', {
        schemaVersion: '1.1.0', id: 'malo', version: '1.0.0', title: 'M', kind: 'json',
        producers: ['productor'],
        fields: { id: { pointer: '/id', required: true } },
        producerRef: { repo: 'productor', path: 'data/a.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/ai.json', sha256: '0'.repeat(64) } },
        artifactRef: { path: 'data/a.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
        consumers: [{ repo: '.foo', expectsVersion: '1.0.0', bindings: {}, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
      });
      const { payload, exitCode } = await run({ root });
      expect(exitCode).toBe(1);
      expect(payload.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('v1 con producers=[".."] no es rechazado por el schema (sin cambios v1)', async () => {
      const root = path.join(tmpDir, 'eco');
      const proj = path.join(root, 'projects', 'productor');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      fs.writeFileSync(path.join(proj, 'contracts', 'ventas-row.json'), JSON.stringify({
        schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'V', kind: 'json',
        schema: { type: 'object' }, samples: ['ventas-row.sample.json'], producers: ['..'], consumers: [],
        dataVersionPointer: '/metadata/contract_version', status: 'active',
      }));
      fs.writeFileSync(path.join(proj, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1', metadata: { contract_version: '5.0.0' } }));
      const { payload, exitCode } = await run({ root });
      // v1 no tiene pattern en producers items: '..' pasa el meta-schema (no META_SCHEMA)
      expect(payload.findings.some((f) => f.code === 'META_SCHEMA')).toBe(false);
    });
  });
});

function exitCodeOrZero(payload) {
  return payload && typeof payload.exitCode === 'number' ? payload.exitCode : 0;
}
