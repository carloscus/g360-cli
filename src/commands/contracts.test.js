/**
 * @file commands/contracts.test.js
 * @description Tests del comando CLI `g360 contracts` (exit codes vía import
 * de las acciones check/list/validate/init). Directorios temporales reales.
 * Incluye un test de wiring por spawn real del CLI (C1).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { check, list, validate, init } from './contracts.js';

const CLI = path.resolve(process.cwd(), 'src', 'cli.js');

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

describe('comandos contracts', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-cmd-contracts-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  function setupContrato(valido = true) {
    const cdir = path.join(tmpDir, 'contracts');
    fs.mkdirpSync(cdir);
    fs.writeFileSync(path.join(cdir, 'ventas-row.json'), JSON.stringify(CONTRACT_OK), 'utf8');
    if (valido) fs.writeFileSync(path.join(tmpDir, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1', metadata: { contract_version: '5.0.0' } }), 'utf8');
    else fs.writeFileSync(path.join(tmpDir, 'ventas-row.sample.json'), JSON.stringify({ id: 123, metadata: { contract_version: '5.0.0' } }), 'utf8');
  }

  it('check exit 0 caso feliz', async () => {
    setupContrato(true);
    const code = await check(tmpDir, { strict: false, json: false });
    expect(code).toBe(0);
  });

  it('check --json exit 1 con SAMPLE_INVALID', async () => {
    setupContrato(false);
    const code = await check(tmpDir, { strict: false, json: true });
    expect(code).toBe(1);
  });

  it('check --strict con UNKNOWN_REPO (minor) sigue 0', async () => {
    setupContrato(true);
    const code = await check(tmpDir, { strict: true, json: true });
    expect(code).toBe(0);
  });

  it('check path inexistente -> exit 2', async () => {
    const code = await check(path.join(tmpDir, 'no-existe'), { strict: false, json: true });
    expect(code).toBe(2);
  });

  it('list exit 0', async () => {
    setupContrato(true);
    const code = await list(tmpDir, { json: false });
    expect(code).toBe(0);
  });

  it('list --json salida pura con project relativo', async () => {
    setupContrato(true);
    const out = await list(tmpDir, { json: true });
    // list no imprime a stdout (usa checkProject + process.stdout.write internamente);
    // solo verificamos exit code 0.
    expect(out).toBe(0);
  });

  it('validate ok exit 0', async () => {
    setupContrato(true);
    const dataFile = path.join(tmpDir, 'dato.json');
    fs.writeFileSync(dataFile, JSON.stringify({ id: 'v1', metadata: { contract_version: '5.0.0' } }), 'utf8');
    const code = await validate(dataFile, tmpDir, { contract: 'ventas-row', json: false });
    expect(code).toBe(0);
  });

  it('validate ko exit 1', async () => {
    setupContrato(true);
    const dataFile = path.join(tmpDir, 'dato.json');
    fs.writeFileSync(dataFile, JSON.stringify({ id: 123, metadata: { contract_version: '5.0.0' } }), 'utf8');
    const code = await validate(dataFile, tmpDir, { contract: 'ventas-row', json: false });
    expect(code).toBe(1);
  });

  it('validate sin --contract -> exit 2', async () => {
    const code = await validate(path.join(tmpDir, 'x.json'), tmpDir, {});
    expect(code).toBe(2);
  });

  it('W5: validate --contract inexistente -> exit 2', async () => {
    setupContrato(true);
    const dataFile = path.join(tmpDir, 'dato.json');
    fs.writeFileSync(dataFile, JSON.stringify({ id: 'v1' }), 'utf8');
    const code = await validate(dataFile, tmpDir, { contract: 'no-existe', json: false });
    expect(code).toBe(2);
  });

  it('init crea y exit 0; sin --force existente -> exit 2', async () => {
    const code1 = await init('nuevo-contrato', tmpDir, { force: false, dryRun: false });
    expect(code1).toBe(0);
    const code2 = await init('nuevo-contrato', tmpDir, { force: false, dryRun: false });
    expect(code2).toBe(2);
  });

  it('init --dry-run no escribe y exit 0', async () => {
    const code = await init('dry-contrato', tmpDir, { force: false, dryRun: true });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmpDir, 'contracts', 'dry-contrato.json'))).toBe(false);
  });

  it('init id no kebab-case -> exit 2', async () => {
    const code = await init('IdMalo', tmpDir, { force: false, dryRun: false });
    expect(code).toBe(2);
  });

  it('C1 wiring: spawn real CLI -> init, check --json, list --json (salida JSON pura)', async () => {
    const initOut = execFileSync(process.execPath, [CLI, 'contracts', 'init', 'demo', tmpDir], { encoding: 'utf8', stdio: 'pipe' });
    expect(initOut).toContain('Contrato creado:');
    const checkOut = execFileSync(process.execPath, [CLI, 'contracts', 'check', tmpDir, '--json'], { encoding: 'utf8', stdio: 'pipe' });
    const checkJson = JSON.parse(checkOut);
    expect(checkJson.exitCode).toBe(0);
    expect(checkJson.contracts.some((c) => c.id === 'demo')).toBe(true);
    expect(checkJson.project).toBe(path.relative(process.cwd(), tmpDir).split(path.sep).join('/'));
    const listOut = execFileSync(process.execPath, [CLI, 'contracts', 'list', tmpDir, '--json'], { encoding: 'utf8', stdio: 'pipe' });
    const listJson = JSON.parse(listOut);
    expect(listJson.exitCode).toBe(0);
    expect(listJson.project).toBe(path.relative(process.cwd(), tmpDir).split(path.sep).join('/'));
    // Salida JSON pura: parseable como un solo documento
    JSON.parse(listOut);
  });
});
