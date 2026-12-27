/**
 * @file src/commands/contracts-ecosystem.test.js
 * @description Tests de integración del modo ecosistema de `g360 contracts`
 * (Q-026a): check --ecosystem, contracts index --ecosystem, validate 1.1.0,
 * init/list v1. Fixtures con fs.mkdtemp reales, sin red, sin repos reales.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { check, index, validate, init, list } from './contracts.js';
import { generateUsageIndex } from '../lib/field-contracts.js';

const CLI = path.resolve(process.cwd(), 'src', 'cli.js');
const crypto = require('crypto');
const sha = (c) => crypto.createHash('sha256').update(c, 'utf8').digest('hex');

const ALIAS_INDEX = {
  schemaVersion: '1.0.0',
  contractVersion: '1.2.0',
  fields: [
    { canonical: 'ID', aliases: ['id'], type: 'string', required: true },
    { canonical: 'MONTO', aliases: [], type: 'number', required: false },
  ],
};

const ARTEFACT_OK = { metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto: 100 }] };

function producerContract(overrides = {}) {
  return {
    schemaVersion: '1.1.0',
    id: 'ventas-row',
    version: '1.2.0',
    title: 'Venta',
    kind: 'json',
    producers: ['g360-ventas-db'],
    fields: {
      id: { pointer: '/id', required: true },
      monto: { pointer: '/monto', required: false },
    },
    producerRef: {
      repo: 'g360-ventas-db',
      path: 'data/artefacto.json',
      script: 'scripts/generar.js',
      contractVersionPointer: '/metadata/contract_version',
      aliasIndex: { path: 'data/alias-index.json', sha256: sha(JSON.stringify(ALIAS_INDEX)) },
    },
    artifactRef: {
      path: 'data/artefacto.json',
      sha256: sha(JSON.stringify(ARTEFACT_OK)),
      itemsPointer: '/items',
    },
    consumers: [
      {
        repo: 'g360-ventas-reportes',
        expectsVersion: '1.2.0',
        bindings: { id: { kind: 'json-pointer', path: '/id', expectedAbsent: false } },
        joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' },
      },
    ],
    ...overrides,
  };
}

describe('contracts ecosystem', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-eco-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  // Crea ecosistema: <root>/projects/<repo>/...
  function makeEcosystem(repos) {
    const root = path.join(tmpDir, 'ecosystem');
    const projects = path.join(root, 'projects');
    fs.mkdirpSync(projects);
    for (const [repoName, files] of Object.entries(repos)) {
      const repoDir = path.join(projects, repoName);
      for (const [rel, content] of Object.entries(files)) {
        const full = path.join(repoDir, rel);
        fs.mkdirpSync(path.dirname(full));
        fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
      }
    }
    return root;
  }

  // usage-index fresco para un consumidor, generado con el contrato del producer.
  // Si ecosystemRoot se provee y el contrato declara producerRef.aliasIndex, se
  // resuelve el índice de alias (W2) para que disco y memoria coincidan.
  async function freshUsageIndex(consumerRepoDir, contract, ecosystemRoot) {
    let c = contract;
    if (ecosystemRoot) {
      const aiRef = (c.producerRef && typeof c.producerRef === 'object') ? c.producerRef.aliasIndex : undefined;
      if (aiRef && aiRef.path) {
        const producerRepo = c.producerRef.repo;
        const producerDir = producerRepo ? path.join(ecosystemRoot, 'projects', producerRepo) : undefined;
        if (producerDir) {
          const { resolveAliasIndex } = await import('../lib/field-contracts.js');
          const resolved = await resolveAliasIndex(producerDir, aiRef, fs);
          if (resolved.ok) c = { ...c, aliasIndexData: resolved.aliasIndex };
        }
      }
    }
    const { index } = await generateUsageIndex(consumerRepoDir, [c], { fs });
    const contractsDir = path.join(consumerRepoDir, 'contracts');
    fs.mkdirpSync(contractsDir);
    fs.writeFileSync(path.join(contractsDir, 'usage-index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8');
    return index;
  }

  describe('check --ecosystem', () => {
    it('exit 0 completo: contracts válidos, usage-index presentes y frescos', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': {
          'reporte.js': 'const ID = 1; const monto = 100;\n',
        },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      const contract = producerContract();
      await freshUsageIndex(consumerDir, contract, root);

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(0);
    });

    it('campo sin binding -> exit 1 con --strict (BINDING_MISSING importante)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: {}, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);

      const res = await check('.', { ecosystem: root, strict: true, json: true });
      expect(res).toBe(1);
    });

    it('joinKey roto (field no es campo) -> exit 1 (JOIN_INVALID crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'nope', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('consumidor ausente / sin dir -> exit 1 (REPO_MISSING crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
      });
      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
      // REPO_MISSING se emite por cada contrato que declara al consumidor faltante (ver salida JSON del spawn real).
      let threw = false;
      try {
        execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--json'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        threw = true;
        expect(err.status).toBe(1);
        const parsed = JSON.parse(String(err.stdout));
        expect(parsed.findings.some((f) => f.code === 'REPO_MISSING')).toBe(true);
      }
      expect(threw).toBe(true);
    });

    it('versión incompatible del consumidor -> exit 1 (CONSUMER_VERSION_MISMATCH crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '9.9.9', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('usage-index missing -> exit 1 (USAGE_INDEX_MISSING crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('usage-index stale (contenido obsoleto) -> exit 1 (USAGE_INDEX_STALE crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      const contractsDir = path.join(consumerDir, 'contracts');
      fs.mkdirpSync(contractsDir);
      // Índice en disco obsoleto (contracts vacíos) vs la regeneración en memoria que sí encuentra usos.
      const staleIndex = { schemaVersion: '1.0.0', generatedBy: 'g360-cli/contracts-index@1', repo: 'g360-ventas-reportes', roots: ['.'], contracts: [] };
      fs.writeFileSync(path.join(contractsDir, 'usage-index.json'), JSON.stringify(staleIndex, null, 2) + '\n', 'utf8');

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('usage-index CRLF vs LF -> no stale tras normalizar (exit 0)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      const contract = { ...producerContract(), aliasIndexData: ALIAS_INDEX };
      const { index } = await generateUsageIndex(consumerDir, [contract], { fs });
      const contractsDir = path.join(consumerDir, 'contracts');
      fs.mkdirpSync(contractsDir);
      fs.writeFileSync(path.join(contractsDir, 'usage-index.json'), JSON.stringify(index, null, 2).replace(/\n/g, '\r\n') + '\r\n', 'utf8');

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(0);
    });

    it('usage-index JSON corrupto -> exit 1 (USAGE_INDEX_INVALID crítico)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      const contractsDir = path.join(consumerDir, 'contracts');
      fs.mkdirpSync(contractsDir);
      fs.writeFileSync(path.join(contractsDir, 'usage-index.json'), '{ no es json', 'utf8');

      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('raiz de ecosistema inexistente -> exit 2', async () => {
      const res = await check('.', { ecosystem: path.join(tmpDir, 'no-existe'), strict: false, json: true });
      expect(res).toBe(2);
    });

    it('ecosistema sin contratos JSON -> NO_CONTRACTS important (exit 1 con --strict, 0 sin strict)', async () => {
      const root = makeEcosystem({
        'g360-ventas-reportes': { 'reporte.js': 'const x = 1;\n' },
      });
      const sinStrict = await check('.', { ecosystem: root, strict: false, json: true });
      expect(sinStrict).toBe(0);
      const conStrict = await check('.', { ecosystem: root, strict: true, json: true });
      expect(conStrict).toBe(1);
      let threw = false;
      try {
        execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--strict', '--json'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        threw = true;
        expect(err.status).toBe(1);
        const p = JSON.parse(String(err.stdout));
        expect(p.findings.some((f) => f.code === 'NO_CONTRACTS')).toBe(true);
      }
      expect(threw).toBe(true);
    });

    it('repo solo-consumidor (solo usage-index en contracts/) con --strict no emite NO_CONTRACTS (DEC-25)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n', 'contracts/.keep': '' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);
      // sin contrato en el consumidor; strict true -> NO_CONTRACTS no debe disparar por este repo
      const res = await check('.', { ecosystem: root, strict: true, json: true });
      expect(res).toBe(0);
      const parsed = JSON.parse(execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--strict', '--json'], { encoding: 'utf8', stdio: 'pipe' }));
      expect(parsed.findings.some((f) => f.code === 'NO_CONTRACTS')).toBe(false);
    });
  });

  describe('contracts index --ecosystem', () => {
    it('genera usage-index en consumidores; dos corridas byte-idénticas', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n', 'contracts/.keep': '' },
        'g360-ventas-analisis': { 'analisis.py': 'ID = 1\n', 'contracts/.keep': '' },
      });
      const c1 = await index('.', { ecosystem: root, dryRun: false, force: false, json: true });
      expect(c1).toBe(0);
      const up = path.join(root, 'projects', 'g360-ventas-reportes', 'contracts', 'usage-index.json');
      const first = fs.readFileSync(up, 'utf8');
      const c2 = await index('.', { ecosystem: root, dryRun: false, force: false, json: true });
      expect(c2).toBe(0);
      const second = fs.readFileSync(up, 'utf8');
      expect(second).toBe(first);
    });

    it('--dry-run no escribe', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n', 'contracts/.keep': '' },
      });
      const up = path.join(root, 'projects', 'g360-ventas-reportes', 'contracts', 'usage-index.json');
      const code = await index('.', { ecosystem: root, dryRun: true, force: false, json: true });
      expect(code).toBe(0);
      expect(fs.existsSync(up)).toBe(false);
    });

    it('sin --force no pisa existente; --force pisa', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);
      const up = path.join(consumerDir, 'contracts', 'usage-index.json');
      const before = fs.readFileSync(up, 'utf8');

      // sin --force: no pisa
      const c1 = await index('.', { ecosystem: root, dryRun: false, force: false, json: true });
      expect(c1).toBe(0);
      expect(fs.readFileSync(up, 'utf8')).toBe(before);

      // con --force: pisa (contenido regenerado, igual porque es fresco)
      const c2 = await index('.', { ecosystem: root, dryRun: false, force: true, json: true });
      expect(c2).toBe(0);
    });

    it('modo local: index en repo consumidor declarado genera; en no consumidor no escribe', async () => {
      const repoDir = path.join(tmpDir, 'repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify(producerContract()), 'utf8');
      // Este repo no es consumidor de sí mismo (consumers es g360-ventas-reportes)
      const code = await index(repoDir, { dryRun: false, force: false, json: true });
      expect(code).toBe(0);
    });

    it('modo local: check <repo> exit 0 caso feliz v1.1.0', async () => {
      const repoDir = path.join(tmpDir, 'repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.mkdirpSync(path.join(repoDir, 'data'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify(producerContract()), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'artefacto.json'), JSON.stringify(ARTEFACT_OK), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'alias-index.json'), JSON.stringify(ALIAS_INDEX), 'utf8');
      const code = await check(repoDir, { strict: false, json: true });
      expect(code).toBe(0);
    });

    it('uso por ALIAS de un campo detectado por el scanner (W2)', async () => {
      const aliasIndexMonto = {
        schemaVersion: '1.0.0',
        contractVersion: '1.2.0',
        fields: [
          { canonical: 'ID', aliases: ['id'], type: 'string', required: true },
          { canonical: 'MONTO_TOTAL', aliases: ['monto'], type: 'number', required: false },
        ],
      };
      const contratoMonto = {
        ...producerContract(),
        fields: { id: { pointer: '/id', required: true }, monto_total: { pointer: '/monto_total', required: false } },
        producerRef: { ...producerContract().producerRef, aliasIndex: { ...producerContract().producerRef.aliasIndex, sha256: sha(JSON.stringify(aliasIndexMonto)) } },
        artifactRef: { ...producerContract().artifactRef, sha256: sha(JSON.stringify({ metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto_total: 100 }] })) },
        consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { monto_total: { kind: 'json-pointer', path: '/monto_total' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
      };
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': contratoMonto,
          'data/artefacto.json': { metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto_total: 100 }] },
          'data/alias-index.json': aliasIndexMonto,
        },
        // el consumidor SOLO usa el alias 'monto', nunca el canonical 'monto_total'
        'g360-ventas-reportes': { 'reporte.js': 'const monto = 100;\n' },
      });
      // El índice de uso se genera con el índice de alias resuelto (W2).
      contratoMonto.aliasIndexData = aliasIndexMonto;
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      const producerDir = path.join(root, 'projects', 'g360-ventas-db');
      await freshUsageIndex(consumerDir, contratoMonto, root);
      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(0);
      // El uso del alias 'monto' debe registrar la ocurrencia del campo 'monto_total'.
      const up = path.join(consumerDir, 'contracts', 'usage-index.json');
      const upContent = fs.readFileSync(up, 'utf8');
      expect(upContent).toContain('MONTO_TOTAL');
    });

    it('BINDING_NO_USAGE sin --strict -> exit 0; con --strict -> exit 1; expectedAbsent:true silencia', async () => {
      const base = producerContract();
      // binding 'id' sin uso en reporte.js (solo 'monto' aparece) -> BINDING_NO_USAGE
      const rootSinUso = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': base,
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const monto = 100;\n' },
      });
      const consumerDir = path.join(rootSinUso, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, base, rootSinUso);
      const sinStrict = await check('.', { ecosystem: rootSinUso, strict: false, json: true });
      expect(sinStrict).toBe(0);
      const conStrict = await check('.', { ecosystem: rootSinUso, strict: true, json: true });
      expect(conStrict).toBe(1);

      // expectedAbsent:true silencia
      const rootSilencio = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id', expectedAbsent: true } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const monto = 100;\n' },
      });
      const consumerDir2 = path.join(rootSilencio, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir2, producerContract(), rootSilencio);
      const conSilencio = await check('.', { ecosystem: rootSilencio, strict: true, json: true });
      expect(conSilencio).toBe(0);
      const parsedSilencio = JSON.parse(execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', rootSilencio, '--strict', '--json'], { encoding: 'utf8', stdio: 'pipe' }));
      expect(parsedSilencio.exitCode).toBe(0);
      expect(parsedSilencio.findings.some((f) => f.code === 'BINDING_NO_USAGE')).toBe(false);
    });

    it('dos generaciones byte-idénticas a RUTAS DISTINTAS (mismos bytes)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n', 'contracts/.keep': '' },
      });
      const c1 = await index('.', { ecosystem: root, dryRun: false, force: false, json: true });
      expect(c1).toBe(0);
      const up1 = path.join(root, 'projects', 'g360-ventas-reportes', 'contracts', 'usage-index.json');
      const first = fs.readFileSync(up1);
      // Segunda generación sobre una ruta distinta (copia del ecosystem) -> mismos bytes
      const root2 = path.join(tmpDir, 'eco2');
      fs.cpSync(root, root2, { recursive: true });
      const c2 = await index('.', { ecosystem: root2, dryRun: false, force: false, json: true });
      expect(c2).toBe(0);
      const up2 = path.join(root2, 'projects', 'g360-ventas-reportes', 'contracts', 'usage-index.json');
      const second = fs.readFileSync(up2);
      expect(second.equals(first)).toBe(true);
    });

    it('symlink interno (apunta a archivo dentro del repo) -> rechazado (W3)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            artifactRef: { ...producerContract().artifactRef, path: 'data/link.json', sha256: sha(JSON.stringify(ARTEFACT_OK)) },
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const producerDir = path.join(root, 'projects', 'g360-ventas-db');
      const target = path.join(producerDir, 'data', 'artefacto.json');
      const link = path.join(producerDir, 'data', 'link.json');
      try { fs.symlinkSync(path.relative(path.join(producerDir, 'data'), target), link, 'file'); } catch { /* symlink no soportado */ }
      const res = await check('.', { ecosystem: root, strict: false, json: true });
      expect(res).toBe(1);
    });

    it('consumer declarado en 2 contratos -> usage-index agrupa ambos; stale con set completo (W1)', async () => {
      const contratoB = { ...producerContract(), id: 'ventas-row-b', version: '1.2.0', consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }] };
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'contracts/ventas-row-b.json': contratoB,
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n', 'contracts/.keep': '' },
      });
      const c1 = await index('.', { ecosystem: root, dryRun: false, force: false, json: true });
      expect(c1).toBe(0);
      const up = path.join(root, 'projects', 'g360-ventas-reportes', 'contracts', 'usage-index.json');
      const idx = JSON.parse(fs.readFileSync(up, 'utf8'));
      const ids = (idx.contracts || []).map((cc) => cc.id);
      expect(ids).toContain('ventas-row');
      expect(ids).toContain('ventas-row-b');
    });

    it('contracts index LOCAL: consumidor declarado happy path exit 0 y --json puro', async () => {
      const repoDir = path.join(tmpDir, 'repo-local');
      // este repo se declara consumidor de sí mismo
      const c = producerContract();
      c.consumers = [{ repo: path.basename(repoDir), expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }];
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.mkdirpSync(path.join(repoDir, 'data'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify(c), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'artefacto.json'), JSON.stringify(ARTEFACT_OK), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'alias-index.json'), JSON.stringify(ALIAS_INDEX), 'utf8');
      const code = await index(repoDir, { dryRun: false, force: true, json: true });
      expect(code).toBe(0);
      const out = execFileSync(process.execPath, [CLI, 'contracts', 'index', repoDir, '--json'], { encoding: 'utf8', stdio: 'pipe' });
      const parsed = JSON.parse(out);
      expect(parsed.exitCode).toBe(0);
      expect(fs.existsSync(path.join(repoDir, 'contracts', 'usage-index.json'))).toBe(true);
    });

    it('contracts index LOCAL: fallo de escritura -> exit 1', async () => {
      const repoDir = path.join(tmpDir, 'repo-nowrite');
      const c = producerContract();
      c.consumers = [{ repo: path.basename(repoDir), expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }];
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.mkdirpSync(path.join(repoDir, 'data'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify(c), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'artefacto.json'), JSON.stringify(ARTEFACT_OK), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'data', 'alias-index.json'), JSON.stringify(ALIAS_INDEX), 'utf8');
      // usage-index previo de solo lectura; --force intenta sobrescribir -> rename falla
      const usagePath = path.join(repoDir, 'contracts', 'usage-index.json');
      fs.writeFileSync(usagePath, '{}', 'utf8');
      try { fs.chmodSync(usagePath, 0o444); } catch { /* chmod no soportado */ }
      const code = await index(repoDir, { dryRun: false, force: true, json: true });
      expect(code).toBe(1);
    });
  });

  describe('spawn real CLI (contratos-ecosystem)', () => {
    it('check --ecosystem --json exit 0 JSON puro', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract(),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
        'g360-ventas-reportes': { 'reporte.js': 'const ID = 1;\n' },
      });
      const consumerDir = path.join(root, 'projects', 'g360-ventas-reportes');
      await freshUsageIndex(consumerDir, producerContract(), root);
      const out = execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--json'], { encoding: 'utf8', stdio: 'pipe' });
      const parsed = JSON.parse(out);
      expect(parsed.exitCode).toBe(0);
      expect(parsed.contracts.some((c) => c.id === 'ventas-row')).toBe(true);
    });

    it('check --ecosystem --json exit 1 con rotura (consumidor ausente)', async () => {
      const root = makeEcosystem({
        'g360-ventas-db': {
          'contracts/ventas-row.json': producerContract({
            consumers: [{ repo: 'g360-ventas-reportes', expectsVersion: '1.2.0', bindings: { id: { kind: 'json-pointer', path: '/id' } }, joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' } }],
          }),
          'data/artefacto.json': ARTEFACT_OK,
          'data/alias-index.json': ALIAS_INDEX,
        },
      });
      let threw = false;
      try {
        execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--json'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        threw = true;
        expect(err.status).toBe(1);
        const parsed = JSON.parse(String(err.stdout));
        expect(parsed.exitCode).toBe(1);
        expect(parsed.findings.some((f) => f.code === 'REPO_MISSING')).toBe(true);
      }
      expect(threw).toBe(true);
    });

    it('raiz inexistente -> exit 2', async () => {
      let threw = false;
      try {
        execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', path.join(tmpDir, 'no'), '--json'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        threw = true;
        expect(err.status).toBe(2);
      }
      expect(threw).toBe(true);
    });
  });

  describe('contratos validate / init / list (v1 intacto)', () => {
    it('validate con contrato 1.1.0 -> exit 2 FIELD_CONTRACT_VALIDATE_UNSUPPORTED', async () => {
      const repoDir = path.join(tmpDir, 'repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify(producerContract()), 'utf8');
      const dataFile = path.join(tmpDir, 'dato.json');
      fs.writeFileSync(dataFile, JSON.stringify({ id: 'A-1' }), 'utf8');
      const code = await validate(dataFile, repoDir, { contract: 'ventas-row', json: false });
      expect(code).toBe(2);
    });

    it('init v1 y list v1 intactos', async () => {
      const repoDir = path.join(tmpDir, 'repo');
      const code1 = await init('mi-contrato', repoDir, { force: false, dryRun: false });
      expect(code1).toBe(0);
      const code2 = await list(repoDir, { json: false });
      expect(code2).toBe(0);
    });
  });
});
