/**
 * @file contracts.test.js
 * @description Tests unitarios del core de contratos (src/lib/contracts.js).
 * Directorios temporales reales con fs.mkdtemp / fs.remove. Sin vi.mock('fs').
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { checkProject, validateData, initContract } from './contracts.js';

const CONTRACT_OK = {
  schemaVersion: '1.0.0',
  id: 'ventas-row',
  version: '5.0.0',
  title: 'Fila de venta',
  kind: 'json',
  schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  samples: ['ventas-row.sample.json'],
  producers: ['g360-ventas-db'],
  consumers: ['g360-ventas-reportes'],
  dataVersionPointer: '/metadata/contract_version',
  status: 'active',
};

const SAMPLE_OK = { id: 'v1', metadata: { contract_version: '5.0.0' } };
const SAMPLE_BAD_VERSION = { id: 'v1', metadata: { contract_version: '4.0.0' } };
const SAMPLE_BAD_SCHEMA = { id: 123, metadata: { contract_version: '5.0.0' } };

describe('contracts core', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-contracts-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function writeContract(dir, contract, fileName = 'ventas-row.json') {
    const cdir = path.join(dir, 'contracts');
    fs.mkdirpSync(cdir);
    fs.writeFileSync(path.join(cdir, fileName), JSON.stringify(contract), 'utf8');
    return path.join(cdir, fileName);
  }

  function writeSample(dir, sample, name = 'ventas-row.sample.json') {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(sample), 'utf8');
  }

  describe('checkProject', () => {
    it('caso feliz: exit 0, contrato ok', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0);
      expect(res.contracts[0].id).toBe('ventas-row');
      expect(res.contracts[0].status).toBe('ok');
      expect(res.summary.critical).toBe(0);
      expect(res.summary.important).toBe(0);
    });

    it('SAMPLE_INVALID -> exit 1', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_BAD_SCHEMA);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'SAMPLE_INVALID' && f.severity === 'critical')).toBe(true);
    });

    it('SAMPLE_VERSION mismatch -> exit 1 critical', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_BAD_VERSION);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'SAMPLE_VERSION')).toBe(true);
    });

    it('SAMPLE_VERSION ausente -> no finding', async () => {
      const c = { ...CONTRACT_OK };
      delete c.dataVersionPointer;
      writeContract(tmpDir, c);
      writeSample(tmpDir, { id: 'x' });
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0);
      expect(res.findings.some((f) => f.code === 'SAMPLE_VERSION')).toBe(false);
    });

    it('UNKNOWN_REPO minor no gatea (exit 0 incluso con --strict)', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_OK);
      const resDefault = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(resDefault.exitCode).toBe(0);
      expect(resDefault.findings.some((f) => f.code === 'UNKNOWN_REPO')).toBe(true);
      expect(resDefault.findings.find((f) => f.code === 'UNKNOWN_REPO').severity).toBe('minor');
      const resStrict = await checkProject(tmpDir, { strict: true, catalog: { repos: {} } }, fs);
      expect(resStrict.exitCode).toBe(0); // minor nunca gatea
    });

    it('PATH_ESCAPE con .. -> critical', async () => {
      writeContract(tmpDir, { ...CONTRACT_OK, samples: ['../outside.json'] });
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'PATH_ESCAPE')).toBe(true);
    });

    it('DUP_ID -> critical', async () => {
      writeContract(tmpDir, CONTRACT_OK, 'ventas-row.json');
      writeContract(tmpDir, CONTRACT_OK, 'ventas-row-dup.json');
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'DUP_ID')).toBe(true);
    });

    it('ID_MISMATCH -> important', async () => {
      const c = { ...CONTRACT_OK, id: 'otro-id' };
      writeContract(tmpDir, c, 'ventas-row.json');
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0); // important sin strict
      expect(res.findings.some((f) => f.code === 'ID_MISMATCH')).toBe(true);
    });

    it('META_SCHEMA: version no semver -> critical', async () => {
      writeContract(tmpDir, { ...CONTRACT_OK, version: 'not-semver' });
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('META_SCHEMA: kind raro -> critical', async () => {
      writeContract(tmpDir, { ...CONTRACT_OK, kind: 'sqlite' });
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('META_SCHEMA: id malformado -> critical', async () => {
      writeContract(tmpDir, { ...CONTRACT_OK, id: 'Id Malo' });
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('CONTRACT_PARSE: JSON invalido -> critical', async () => {
      const cdir = path.join(tmpDir, 'contracts');
      fs.mkdirpSync(cdir);
      fs.writeFileSync(path.join(cdir, 'malo.json'), '{ no es json', 'utf8');
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'CONTRACT_PARSE')).toBe(true);
    });

    it('SCHEMA_REF_EXTERNAL: $ref http -> critical', async () => {
      const { schema: _ignored, ...c } = { ...CONTRACT_OK, schemaRef: 'schemas/x.json' }; // meta-schema rechaza schema+schemaRef juntos
      const sdir = path.join(tmpDir, 'schemas');
      fs.mkdirpSync(sdir);
      fs.writeFileSync(path.join(sdir, 'x.json'), JSON.stringify({ $ref: 'http://example.com/y.json' }), 'utf8');
      writeContract(tmpDir, c);
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'SCHEMA_REF_EXTERNAL')).toBe(true);
    });

    it('SAMPLE_TOO_LARGE: >2 MB -> important, no parsea', async () => {
      const big = { id: 'x', padding: 'a'.repeat(3 * 1024 * 1024) };
      writeContract(tmpDir, { ...CONTRACT_OK, samples: ['big.json'] });
      fs.writeFileSync(path.join(tmpDir, 'big.json'), JSON.stringify(big), 'utf8');
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.findings.some((f) => f.code === 'SAMPLE_TOO_LARGE')).toBe(true);
      expect(res.findings.some((f) => f.code === 'SAMPLE_INVALID')).toBe(false);
    });

    it('BOM en contrato -> parsea bien', async () => {
      const cdir = path.join(tmpDir, 'contracts');
      fs.mkdirpSync(cdir);
      fs.writeFileSync(path.join(cdir, 'bom.json'), '\uFEFF' + JSON.stringify(CONTRACT_OK), 'utf8');
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0);
    });

    it('BOM en sample -> parsea bien', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      fs.writeFileSync(path.join(tmpDir, 'ventas-row.sample.json'), '\uFEFF' + JSON.stringify(SAMPLE_OK), 'utf8');
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0);
    });

    it('dataVersionPointer con ~0/~1/índice/ausente', async () => {
      // RFC6901: ~1 -> /, ~0 -> ~ (ese orden). Pointer /metadata/contract~1version decodifica a metadata['contract/version'].
      const c = { ...CONTRACT_OK, dataVersionPointer: '/metadata/contract~1version', samples: ['s.json'] };
      writeContract(tmpDir, c);
      writeSample(tmpDir, { id: 'a', metadata: { 'contract/version': '5.0.0' } }, 's.json');
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(0);
      expect(res.findings.some((f) => f.code === 'SAMPLE_VERSION')).toBe(false);
    });

    it('NO_CONTRACTS con --strict -> important y exit 1; sin --strict -> 0 (E8/E12)', async () => {
      const res1 = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res1.exitCode).toBe(0);
      const res2 = await checkProject(tmpDir, { strict: true, catalog: { repos: {} } }, fs);
      expect(res2.exitCode).toBe(1); // important gatea con --strict (E8)
      expect(res2.findings.some((f) => f.code === 'NO_CONTRACTS')).toBe(true);
    });

    it('C2: contrato sin id entre 2+ contratos -> META_SCHEMA, no crashea el sort', async () => {
      const cdir = path.join(tmpDir, 'contracts');
      fs.mkdirpSync(cdir);
      fs.writeFileSync(path.join(cdir, 'sin-id.json'), JSON.stringify({}), 'utf8');
      fs.writeFileSync(path.join(cdir, 'valido.json'), JSON.stringify(CONTRACT_OK), 'utf8');
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.contracts.length).toBe(2);
      expect(res.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('PATH_ESCAPE symlink/junction apunta fuera del proyecto -> critical', async () => {
      const outside = path.join(os.tmpdir(), 'g360-symlink-outside.json');
      fs.writeFileSync(outside, JSON.stringify({ id: 'x' }), 'utf8');
      const link = path.join(tmpDir, 'contracts', 'link.json');
      fs.mkdirpSync(path.join(tmpDir, 'contracts'));
      try {
        fs.symlinkSync(path.relative(path.join(tmpDir, 'contracts'), outside), link, 'file');
      } catch (err) {
        const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
        expect(res.exitCode).toBe(0);
        return;
      }
      const c = { ...CONTRACT_OK, samples: ['contracts/link.json'] };
      writeContract(tmpDir, c);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'PATH_ESCAPE')).toBe(true);
    });

    it('E13: contract.schema.json rechaza schemaVersion ausente (meta-schema)', async () => {
      const cdir = path.join(tmpDir, 'contracts');
      fs.mkdirpSync(cdir);
      const sinVersion = { ...CONTRACT_OK };
      delete sinVersion.schemaVersion;
      fs.writeFileSync(path.join(cdir, 'sin-version.json'), JSON.stringify(sinVersion), 'utf8');
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'META_SCHEMA')).toBe(true);
    });

    it('schemaRef que escapa del proyecto -> PATH_ESCAPE (no SCHEMA_COMPILE)', async () => {
      const c = { ...CONTRACT_OK, schemaRef: '../fuera.schema.json' };
      delete c.schema;
      writeContract(tmpDir, c);
      writeSample(tmpDir, SAMPLE_OK);
      const res = await checkProject(tmpDir, { strict: false, catalog: { repos: {} } }, fs);
      expect(res.exitCode).toBe(1);
      expect(res.findings.some((f) => f.code === 'PATH_ESCAPE')).toBe(true);
      expect(res.findings.some((f) => f.code === 'SCHEMA_COMPILE')).toBe(false);
    });
  });

  describe('validateData', () => {
    it('ok: dato válido -> valid true', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_OK);
      const res = await validateData(tmpDir, 'ventas-row', { id: 'v1', metadata: { contract_version: '5.0.0' } }, fs, { repos: {} });
      expect(res.valid).toBe(true);
      expect(res.errors).toEqual([]);
    });

    it('ko: dato inválido -> valid false, errors DATA_INVALID, no isError', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      writeSample(tmpDir, SAMPLE_OK);
      const res = await validateData(tmpDir, 'ventas-row', { id: 123, metadata: { contract_version: '5.0.0' } }, fs, { repos: {} });
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.code === 'DATA_INVALID')).toBe(true);
    });

    it('contrato inexistente -> error CONTRACT_NOT_FOUND', async () => {
      writeContract(tmpDir, CONTRACT_OK);
      const res = await validateData(tmpDir, 'no-existe', { id: 'x' }, fs, { repos: {} });
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.code === 'CONTRACT_NOT_FOUND')).toBe(true);
    });
  });

  describe('initContract', () => {
    it('crea archivo kebab-case, escritura atómica O_EXCL', async () => {
      const res = await initContract(tmpDir, 'mi-contrato', { force: false, dryRun: false }, fs);
      expect(res.ok).toBe(true);
      expect(res.wrote).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, 'contracts', 'mi-contrato.json'))).toBe(true);
      const contenido = fs.readJsonSync(path.join(tmpDir, 'contracts', 'mi-contrato.json'));
      expect(contenido.id).toBe('mi-contrato');
    });

    it('sin --force y ya existe -> error (exit 2 en CLI)', async () => {
      await initContract(tmpDir, 'mi-contrato', { force: false, dryRun: false }, fs);
      const res = await initContract(tmpDir, 'mi-contrato', { force: false, dryRun: false }, fs);
      expect(res.ok).toBe(false);
      expect(res.error).toContain('ya existe');
    });

    it('--dry-run no escribe', async () => {
      const res = await initContract(tmpDir, 'mi-contrato', { force: false, dryRun: true }, fs);
      expect(res.dryRun).toBe(true);
      expect(res.wrote).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'contracts', 'mi-contrato.json'))).toBe(false);
    });

    it('id no kebab-case -> error', async () => {
      const res = await initContract(tmpDir, 'IdMalo', { force: false, dryRun: false }, fs);
      expect(res.ok).toBe(false);
    });
  });
});
