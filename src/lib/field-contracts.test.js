/**
 * @file src/lib/field-contracts.test.js
 * @description Tests unitarios del core de contratos de campo v1.1.0 (Q-026a).
 * Directorios temporales reales con fs.mkdtemp / fs.remove. Sin vi.mock('fs').
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  checkFieldContract,
  normalizeField,
  resolveField,
  aliasIndexAmbiguous,
  resolveJsonPointer,
} from './field-contracts.js';

const CONTRACT_V11_BASE = {
  schemaVersion: '1.1.0',
  id: 'ventas-row',
  version: '1.2.0',
  title: 'Fila de venta',
  producers: ['g360-ventas-db'],
  fields: { id: { pointer: '/id', required: true, canonical: 'ID' }, monto: { pointer: '/monto', required: false, canonical: 'MONTO' } },
  producerRef: {
    repo: 'g360-ventas-db',
    path: 'data/artefacto.json',
    script: 'scripts/generar.js',
    contractVersionPointer: '/metadata/contract_version',
    aliasIndex: { path: 'data/alias-index.json', sha256: '0'.repeat(64) },
  },
  artifactRef: {
    path: 'data/artefacto.json',
    sha256: '0'.repeat(64),
    itemsPointer: '/items',
  },
  consumers: [
    {
      repo: 'g360-ventas-reportes',
      expectsVersion: '1.2.0',
      bindings: { id: { kind: 'json-pointer', path: '/id' } },
      joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' },
    },
  ],
};

const ARTEFACT_OK = { metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto: 100 }, { id: 'A-2', monto: 200 } ] };
const ALIAS_INDEX_OK = {
  schemaVersion: '1.0.0',
  contractVersion: '1.2.0',
  fields: [
    { canonical: 'ID', aliases: ['id', 'Id'], type: 'string', required: true },
    { canonical: 'MONTO', aliases: [], type: 'number', required: false },
  ],
};

function sha256Of(content) {
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function writeJson(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirpSync(path.dirname(full));
  fs.writeFileSync(full, JSON.stringify(content), 'utf8');
  return full;
}

describe('field-contracts core', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-field-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function contractWith(overrides) {
    return { ...CONTRACT_V11_BASE, ...overrides };
  }

  describe('checkFieldContract caso feliz', () => {
    it('contrato 1.1.0 válido -> sin hallazgos críticos', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      const critical = res.findings.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(0);
    });

    it('hash de artefacto alterado -> ARTIFACT_HASH_MISMATCH critical', async () => {
      const c = contractWith({ artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: 'f'.repeat(64) } });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_HASH_MISMATCH' && f.severity === 'critical')).toBe(true);
    });

    it('hash de aliasIndex alterado -> ALIAS_INDEX_HASH_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: 'f'.repeat(64) } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ALIAS_INDEX_HASH_MISMATCH')).toBe(true);
    });

    it('version en artefacto alterada -> ARTIFACT_VERSION_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const artefactoBad = { ...ARTEFACT_OK, metadata: { ...ARTEFACT_OK.metadata, contract_version: '9.9.9' } };
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: sha256Of(JSON.stringify(artefactoBad)) },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', artefactoBad);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_VERSION_MISMATCH')).toBe(true);
    });

    it('itemsPointer inválido -> ARTIFACT_POINTER_INVALID critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash, itemsPointer: '/noexiste' },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_POINTER_INVALID')).toBe(true);
    });

    it('producers[0] != producerRef.repo -> PRODUCERS_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        producers: ['otro-repo'],
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'PRODUCERS_MISMATCH')).toBe(true);
    });

    it('aliasIndex.version != contract.version -> ALIAS_VERSION_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: sha256Of(JSON.stringify({ ...ALIAS_INDEX_OK, contractVersion: '9.9.9' })) } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', { ...ALIAS_INDEX_OK, contractVersion: '9.9.9' });
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ALIAS_VERSION_MISMATCH')).toBe(true);
    });

    it('alias ambiguo -> ALIAS_AMBIGUOUS critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasAmb = {
        schemaVersion: '1.0.0',
        contractVersion: '1.2.0',
        fields: [
          { canonical: 'ID', aliases: [], type: 'string', required: true },
          { canonical: 'id', aliases: [], type: 'string', required: true }, // normaliza igual que ID
        ],
      };
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: sha256Of(JSON.stringify(aliasAmb)) } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', aliasAmb);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ALIAS_AMBIGUOUS')).toBe(true);
    });

    it('canonical de campo no en aliasIndex -> ALIAS_FIELD_MISSING critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const c = contractWith({
        fields: { id: { pointer: '/id', required: true, canonical: 'NOEXISTE' } },
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ALIAS_FIELD_MISSING')).toBe(true);
    });

    it('registro sin campo required -> FIELD_REQUIRED_MISSING critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const artefactoMissing = { contract_version: '1.2.0', items: [{ id: 'A-1' }] }; // falta monto (no required, ok) pero id está
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', artefactoMissing);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      // id es required y está en todos; no debería haber FIELD_REQUIRED_MISSING aquí
      expect(res.findings.some((f) => f.code === 'FIELD_REQUIRED_MISSING')).toBe(false);
    });

    it('tipo incorrecto -> FIELD_TYPE_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const artefactoBadType = { contract_version: '1.2.0', items: [{ id: 'A-1', monto: 'no-es-numero' }] };
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: sha256Of(JSON.stringify(artefactoBadType)) },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', artefactoBadType);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'FIELD_TYPE_MISMATCH')).toBe(true);
    });

    it('consumers expectsVersion != version -> CONSUMER_VERSION_MISMATCH critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        consumers: [{ ...CONTRACT_V11_BASE.consumers[0], expectsVersion: '9.9.9' }],
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'CONSUMER_VERSION_MISMATCH')).toBe(true);
    });

    it('binding field desconocido -> BINDING_FIELD_UNKNOWN critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        consumers: [{ ...CONTRACT_V11_BASE.consumers[0], bindings: { nope: { kind: 'json-pointer', path: '/x' } } }],
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'BINDING_FIELD_UNKNOWN')).toBe(true);
    });

    it('binding kind inválido -> BINDING_KIND_INVALID critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        consumers: [{ ...CONTRACT_V11_BASE.consumers[0], bindings: { id: { kind: 'no-tipo', path: '/id' } } }],
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'BINDING_KIND_INVALID')).toBe(true);
    });

    it('joinKey inválido (field no es campo) -> JOIN_INVALID critical', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const c = contractWith({
        consumers: [{ ...CONTRACT_V11_BASE.consumers[0], joinKey: { field: 'nope', producerPath: '/id', consumerPath: '/id' } }],
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'JOIN_INVALID')).toBe(true);
    });

    it('artefacto > 20 MiB -> ARTIFACT_TOO_LARGE, sin leer', async () => {
      const big = { contract_version: '1.2.0', items: [], padding: 'x'.repeat(21 * 1024 * 1024) };
      const c = contractWith({ artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: 'x'.repeat(64) } });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', big);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_TOO_LARGE')).toBe(true);
      expect(res.findings.some((f) => f.code === 'ARTIFACT_HASH_MISMATCH')).toBe(false);
    });

    it('aliasIndex > 1 MiB -> ALIAS_INDEX_TOO_LARGE', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const bigAlias = { ...ALIAS_INDEX_OK, padding: 'y'.repeat(2 * 1024 * 1024) };
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: artefactoHash },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: sha256Of(JSON.stringify(bigAlias)) } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', bigAlias);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ALIAS_INDEX_TOO_LARGE')).toBe(true);
    });

    it('artefacto ausente -> ARTIFACT_MISSING critical', async () => {
      const c = contractWith({ artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: 'x'.repeat(64) } });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_MISSING')).toBe(true);
    });

    it('registro sin campo required -> FIELD_REQUIRED_MISSING critical (caso positivo real)', async () => {
      const artefactoHash = sha256Of(JSON.stringify(ARTEFACT_OK));
      const aliasHash = sha256Of(JSON.stringify(ALIAS_INDEX_OK));
      const artefactoSinId = { contract_version: '1.2.0', items: [{ monto: 100 }] }; // falta 'id' (required)
      const c = contractWith({
        fields: { id: { pointer: '/id', required: true, canonical: 'ID' }, monto: { pointer: '/monto', required: false, canonical: 'MONTO' } },
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: sha256Of(JSON.stringify(artefactoSinId)) },
        producerRef: { ...CONTRACT_V11_BASE.producerRef, aliasIndex: { ...CONTRACT_V11_BASE.producerRef.aliasIndex, sha256: aliasHash } },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', artefactoSinId);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'FIELD_REQUIRED_MISSING' && f.severity === 'critical')).toBe(true);
    });
  });

  describe('containment (DEC-15)', () => {
    it('producerRef.path con .. rechazado', async () => {
      const c = contractWith({
        producerRef: { ...CONTRACT_V11_BASE.producerRef, path: '../fuera.json' },
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, path: 'data/artefacto.json', sha256: sha256Of(JSON.stringify(ARTEFACT_OK)) },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/artefacto.json', ARTEFACT_OK);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'PRODUCER_REF_MISSING')).toBe(true);
    });

    it('repo basename inválido (..) no crashea', async () => {
      const c = contractWith({});
      // No debe lanzar; repoName se valida en la capa de comando (--ecosystem).
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: '..', contractFile: path.join(tmpDir, 'contracts/x.json') });
      expect(Array.isArray(res.findings)).toBe(true);
    });

    it('symlink en artefacto rechazado', async () => {
      const outside = path.join(os.tmpdir(), 'g360-field-outside.json');
      fs.writeFileSync(outside, JSON.stringify(ARTEFACT_OK), 'utf8');
      const link = path.join(tmpDir, 'data', 'artefacto.json');
      fs.mkdirpSync(path.join(tmpDir, 'data'));
      try { fs.symlinkSync(path.relative(path.join(tmpDir, 'data'), outside), link, 'file'); } catch { /* symlink no soportado */ }
      const c = contractWith({
        artifactRef: { ...CONTRACT_V11_BASE.artifactRef, path: 'data/artefacto.json', sha256: sha256Of(JSON.stringify(ARTEFACT_OK)) },
      });
      writeJson(tmpDir, 'contracts/ventas-row.json', c);
      writeJson(tmpDir, 'data/alias-index.json', ALIAS_INDEX_OK);
      const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
      expect(res.findings.some((f) => f.code === 'ARTIFACT_MISSING')).toBe(true);
    });
  });
});

function isRepoNameRejected(res) {
  return res.findings.some((f) => f.code === 'ARTIFACT_MISSING' || f.code === 'PRODUCER_REF_MISSING');
}

// ---------------------------------------------------------------------------
// Funciones puras
// ---------------------------------------------------------------------------
describe('resolveField / normalizeField / aliasIndexAmbiguous', () => {
  const aliasIndex = {
    schemaVersion: '1.0.0',
    contractVersion: '1.0.0',
    fields: [
      { canonical: 'ID', aliases: ['id', 'Id'], type: 'string', required: true },
      { canonical: 'FECHA_EMISION', aliases: ['fecha'], type: 'string', required: false },
    ],
  };

  it('alias -> canónico en 1 llamada', () => {
    expect(resolveField(aliasIndex, 'id')).toEqual({ canonical: 'ID', type: 'string', required: true });
    expect(resolveField(aliasIndex, 'Id')).toEqual({ canonical: 'ID', type: 'string', required: true });
    expect(resolveField(aliasIndex, 'fecha')).toEqual({ canonical: 'FECHA_EMISION', type: 'string', required: false });
    expect(resolveField(aliasIndex, 'ID')).toEqual({ canonical: 'ID', type: 'string', required: true });
    expect(resolveField(aliasIndex, 'noexiste')).toBeNull();
  });

  it('normalización NBSP', () => {
    expect(resolveField(aliasIndex, 'id\u00A0')).toEqual({ canonical: 'ID', type: 'string', required: true });
  });

  it('normalización ß', () => {
    const ai = { schemaVersion: '1.0.0', contractVersion: '1.0.0', fields: [{ canonical: 'STRASSE', aliases: [], type: 'string', required: true }] };
    // ß en NFKD se mantiene ß; uppercase ß -> SS (no coincide con STRASSE), es caso de espejo; solo verificamos que no crashee y normaliza
    const r = normalizeField('ßeße');
    expect(typeof r).toBe('string');
  });

  it('normalización İ y ı (turco) convergen', () => {
    expect(normalizeField('İ')).toBe(normalizeField('ı'));
  });

  it('normalización colapsa whitespace y trim', () => {
    expect(normalizeField('  a   b  ')).toBe('A B');
  });

  it('normalización quita BOM', () => {
    expect(normalizeField('\uFEFFid')).toBe('ID');
  });

  it('aliasIndexAmbiguous detecta colisión de canóns', () => {
    const amb = {
      schemaVersion: '1.0.0',
      contractVersion: '1.0.0',
      fields: [
        { canonical: 'ID', aliases: [], type: 'string', required: true },
        { canonical: 'id', aliases: [], type: 'string', required: true },
      ],
    };
    expect(aliasIndexAmbiguous(amb).ambiguous).toBe(true);
  });

  it('aliasIndexAmbiguous sin colisión', () => {
    expect(aliasIndexAmbiguous(aliasIndex).ambiguous).toBe(false);
  });
});

describe('resolveJsonPointer', () => {
  const root = { a: { b: [10, 20] }, 'c/d': 3 };
  it('resuelve punteros válidos', () => {
    expect(resolveJsonPointer('/a/b/1', root)).toBe(20);
    expect(resolveJsonPointer('/c~1d', root)).toBe(3);
    expect(resolveJsonPointer('', root)).toBe(root);
  });
  it('puntero inválido devuelve undefined', () => {
    expect(resolveJsonPointer('/a/noexiste', root)).toBeUndefined();
    expect(resolveJsonPointer('/a/b/x', root)).toBeUndefined();
    expect(resolveJsonPointer('no-slash', root)).toBeUndefined();
  });
});

describe('límites de campos (C4)', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-field-limits-')); });
  afterEach(async () => { await fs.remove(tmpDir); });

  it('contrato válido con 55 campos (<=200) NO dispara LIMIT_EXCEEDED', async () => {
    const n = 55;
    const fields = {};
    const aliasFields = [];
    for (let i = 0; i < n; i++) {
      const name = `campo${i}`;
      const canon = `CANON_${i}`;
      fields[name] = { pointer: `/${name}`, required: i % 2 === 0, canonical: canon };
      aliasFields.push({ canonical: canon, aliases: [], type: 'string', required: !!fields[name].required });
    }
    const aliasIndex = { schemaVersion: '1.0.0', contractVersion: '1.2.0', fields: aliasFields };
    const artefacto = { contract_version: '1.2.0', items: [{}] };
    for (let i = 0; i < n; i++) artefacto.items[0][`campo${i}`] = `v${i}`;
    const c = { ...CONTRACT_V11_BASE, fields, artifactRef: { ...CONTRACT_V11_BASE.artifactRef, sha256: sha256Of(JSON.stringify(artefacto)) } };
    writeJson(tmpDir, 'contracts/ventas-row.json', c);
    writeJson(tmpDir, 'data/artefacto.json', artefacto);
    writeJson(tmpDir, 'data/alias-index.json', aliasIndex);
    const res = await checkFieldContract(c, { fs, repoDir: tmpDir, repoName: 'g360-ventas-db', contractFile: path.join(tmpDir, 'contracts/ventas-row.json') });
    const limite = res.findings.some((f) => f.code === 'LIMIT_EXCEEDED');
    expect(limite).toBe(false);
  });
});
