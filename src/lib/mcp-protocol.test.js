/**
 * @file mcp-protocol.test.js
 * @description Tests unitarios del handler JSON-RPC puro (src/lib/mcp-protocol.js).
 * Sin red, sin stdio real: se invoca handleRequest / parseLine directamente.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { handleRequest, parseLine } from './mcp-protocol.js';

const ROOT = '/tmp/g360-mcp-root';

const sha = (c) => crypto.createHash('sha256').update(c, 'utf8').digest('hex');

async function req(root, method, params, id = 1, jsonrpc = '2.0') {
  return handleRequest(root, { jsonrpc, method, params, id });
}

describe('mcp-protocol', () => {
  it('initialize responde protocolVersion y capacidades', async () => {
    const res = await req(ROOT, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    expect(res.jsonrpc).toBe('2.0');
    expect(res.result.protocolVersion).toBe('2024-11-05');
    expect(res.result.capabilities.tools).toEqual({});
    expect(res.result.serverInfo.name).toBe('g360');
  });

  it('notifications/initialized no devuelve respuesta', async () => {
    const res = await handleRequest(ROOT, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res).toBeNull();
  });

  it('ping devuelve {}', async () => {
    const res = await req(ROOT, 'ping', {});
    expect(res.result).toEqual({});
  });

  it('tools/list devuelve exactamente 6 tools con inputSchema', async () => {
    const res = await req(ROOT, 'tools/list', {});
    const tools = res.result.tools;
    expect(tools.length).toBe(6);
    const names = tools.map((t) => t.name);
    expect(names).toEqual([
      'contracts_list',
      'contract_get',
      'contract_validate',
      'contracts_check',
      'field_resolve',
      'field_usages',
    ]);
    for (const t of tools) {
      expect(t.inputSchema).toHaveProperty('type', 'object');
    }
    // contracts_check acepta ecosystem (aditivo, DEC-27)
    const check = tools.find((t) => t.name === 'contracts_check');
    expect(check.inputSchema.properties.ecosystem).toBeDefined();
    // field_resolve requiere field
    const fr = tools.find((t) => t.name === 'field_resolve');
    expect(fr.inputSchema.required).toEqual(['field']);
    // field_usages requiere field y project
    const fu = tools.find((t) => t.name === 'field_usages');
    expect(fu.inputSchema.required).toEqual(['field', 'project']);
  });

  let realRoot;

  beforeEach(async () => {
    realRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mcp-root-'));
  });

  afterEach(async () => {
    await fs.remove(realRoot);
  });

  it('tools/call contracts_check sobre proyecto inexistente (relativo) -> result exitCode 2', async () => {
    const res = await req(realRoot, 'tools/call', { name: 'contracts_check', arguments: { project: 'no-existe' } });
    expect(res.error).toBeUndefined();
    expect(JSON.parse(res.result.content[0].text).exitCode).toBe(2);
    expect(res.result.content[0].type).toBe('text');
    expect(res.result.isError).toBe(false);
  });

  it('project absoluto / escape -> -32602 (contencion E4)', async () => {
    const resAbs = await req(realRoot, 'tools/call', { name: 'contracts_check', arguments: { project: '/etc/passwd' } });
    expect(resAbs.error.code).toBe(-32602);
    const resEsc = await req(realRoot, 'tools/call', { name: 'contracts_check', arguments: { project: '../escape' } });
    expect(resEsc.error.code).toBe(-32602);
  });

  it('tools/call contracts_check sobre proyecto existente sin contracts/ -> exitCode 0', async () => {
    const res = await req(realRoot, 'tools/call', { name: 'contracts_check', arguments: { project: '.' } });
    expect(res.error).toBeUndefined();
    expect(JSON.parse(res.result.content[0].text).exitCode).toBe(0);
  });

  it('herramienta desconocida -> -32602', async () => {
    const res = await req(ROOT, 'tools/call', { name: 'no-existe', arguments: {} });
    expect(res.error.code).toBe(-32602);
  });

  it('metodo desconocido -> -32601', async () => {
    const res = await req(ROOT, 'metodo/fantasma', {});
    expect(res.error.code).toBe(-32601);
  });

  it('params invalidos en tools/call (sin name) -> -32602', async () => {
    const res = await req(ROOT, 'tools/call', {});
    expect(res.error.code).toBe(-32602);
  });

  it('id 0 es valido y responde', async () => {
    const res = await req(ROOT, 'ping', {}, 0);
    expect(res.id).toBe(0);
    expect(res.result).toEqual({});
  });
});

describe('mcp-protocol parseLine', () => {
  it('linea invalida JSON -> -32700 id null', () => {
    const r = parseLine('{ no es json');
    expect(r.ok).toBe(false);
    expect(r.response.id).toBe(null);
    expect(r.response.error.code).toBe(-32700);
  });

  it('linea vacia -> ok sin request', () => {
    const r = parseLine('');
    expect(r.ok).toBe(true);
    expect(r.request).toBeNull();
  });

  it('linea valida -> ok con request', () => {
    const r = parseLine('{"jsonrpc":"2.0","id":1,"method":"ping","params":{}}');
    expect(r.ok).toBe(true);
    expect(r.request.method).toBe('ping');
  });
});

describe('mcp-protocol contract_validate con contrato real', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mcp-validate-'));
    const cdir = path.join(tmpDir, 'contracts');
    fs.mkdirpSync(cdir);
    fs.writeFileSync(path.join(cdir, 'ventas-row.json'), JSON.stringify({
      schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta',
      kind: 'json',
      schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      samples: ['ventas-row.sample.json'], producers: ['g360-ventas-db'], consumers: [],
      status: 'active',
    }), 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1' }), 'utf8');
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('dato invalido -> valid:false, errors DATA_INVALID, SIN isError', async () => {
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contract_validate', arguments: { id: 'ventas-row', data: { id: 123 } } },
    });
    expect(res.error).toBeUndefined();
    const body = JSON.parse(res.result.content[0].text);
    expect(res.result.content[0].type).toBe('text');
    expect(res.result.isError).toBe(false);
    expect(body.valid).toBe(false);
    expect(body.errors.some((e) => e.code === 'DATA_INVALID')).toBe(true);
  });

  it('contrato inexistente -> -32602 (E11)', async () => {
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contract_validate', arguments: { id: 'no-existe', data: { a: 1 } } },
    });
    expect(res.error.code).toBe(-32602);
  });
});

describe('mcp-protocol contract_get y contracts_list (fixture real)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mcp-get-'));
    const cdir = path.join(tmpDir, 'contracts');
    fs.mkdirpSync(cdir);
    fs.writeFileSync(path.join(cdir, 'ventas-row.json'), JSON.stringify({
      schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta',
      kind: 'json',
      schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      samples: ['ventas-row.sample.json'], producers: ['g360-ventas-db'], consumers: [],
      status: 'active',
    }), 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1' }), 'utf8');
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('contracts_list devuelve los contratos descubiertos', async () => {
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contracts_list', arguments: { project: '.' } },
    });
    expect(res.error).toBeUndefined();
    const body = JSON.parse(res.result.content[0].text);
    expect(res.result.content[0].type).toBe('text');
    expect(res.result.isError).toBe(false);
    expect(body.contracts.some((c) => c.id === 'ventas-row')).toBe(true);
  });

  it('contract_get devuelve envelope + estado de samples (C4 contención)', async () => {
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contract_get', arguments: { id: 'ventas-row', project: '.' } },
    });
    expect(res.error).toBeUndefined();
    const body = JSON.parse(res.result.content[0].text);
    expect(res.result.content[0].type).toBe('text');
    expect(res.result.isError).toBe(false);
    expect(body.contract.id).toBe('ventas-row');
    expect(Array.isArray(body.samples)).toBe(true);
    expect(body.samples.some((s) => s.file === 'ventas-row.sample.json' && s.exists)).toBe(true);
  });

  it('contract_get schemaRef que escapa del proyecto -> no incluye schemaRef, error de path (C4/W2)', async () => {
    const cdir = path.join(tmpDir, 'contracts');
    fs.writeFileSync(path.join(cdir, 'escape.json'), JSON.stringify({
      schemaVersion: '1.0.0', id: 'escape', version: '1.0.0', title: 'Escape',
      kind: 'json',
      schema: { type: 'object' },
      samples: ['../outside.json'], // PATH_ESCAPE
      producers: ['g360-ventas-db'], consumers: [],
      status: 'active',
    }), 'utf8');
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contract_get', arguments: { id: 'escape', project: '.' } },
    });
    expect(res.error).toBeUndefined();
    const body = JSON.parse(res.result.content[0].text);
    const esc = body.samples.find((s) => s.file === '../outside.json');
    expect(esc).toBeDefined();
    expect(esc.contained).toBe(false);
  });

  it('contrato inexistente en contract_get -> -32602', async () => {
    const res = await handleRequest(tmpDir, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'contract_get', arguments: { id: 'no-existe', project: '.' } },
    });
    expect(res.error.code).toBe(-32602);
  });
});

describe('mcp-protocol initialize E2', () => {
  it('cliente anuncia protocolo distinto -> responde 2024-11-05 y llama al log', async () => {
    const logs = [];
    const res = await handleRequest('/tmp/x', {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-01-01', capabilities: {}, clientInfo: { name: 's', version: '1' } },
    }, (m) => logs.push(m));
    expect(res.result.protocolVersion).toBe('2024-11-05');
    expect(logs.length).toBe(1);
    expect(logs[0]).toContain('2025-01-01');
  });

  it('cliente anuncia protocolo igual -> responde 2024-11-05 sin log', async () => {
    const logs = [];
    const res = await handleRequest('/tmp/x', {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 's', version: '1' } },
    }, (m) => logs.push(m));
    expect(res.result.protocolVersion).toBe('2024-11-05');
    expect(logs.length).toBe(0);
  });
});

describe('mcp-protocol field_resolve / field_usages / contracts_check ecosystem', () => {
  let realRoot;

  beforeEach(async () => {
    realRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mcp-field-'));
  });

  afterEach(async () => {
    await fs.remove(realRoot);
  });

  function writeJson(dir, rel, content) {
    const full = path.join(dir, rel);
    fs.mkdirpSync(path.dirname(full));
    fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return full;
  }

  function makeRepo110(repoName, overrides = {}) {
    const repoDir = path.join(realRoot, 'projects', repoName);
    fs.mkdirpSync(path.join(repoDir, 'contracts'));
    fs.mkdirpSync(path.join(repoDir, 'data'));
    const aliasIndex = {
      schemaVersion: '1.0.0',
      contractVersion: '1.2.0',
      fields: [
        { canonical: 'ID', aliases: ['id', 'Id'], type: 'string', required: true },
        { canonical: 'MONTO', aliases: [], type: 'number', required: false },
      ],
    };
    writeJson(path.join(repoDir, 'data'), 'alias-index.json', aliasIndex);
    const contract = {
      schemaVersion: '1.1.0',
      id: 'ventas-row',
      version: '1.2.0',
      title: 'Venta',
      kind: 'json',
      producers: [repoName],
      fields: { id: { pointer: '/id', required: true }, monto: { pointer: '/monto', required: false } },
      producerRef: {
        repo: repoName,
        path: 'data/artefacto.json',
        script: 'scripts/generar.js',
        contractVersionPointer: '/metadata/contract_version',
        aliasIndex: { path: 'data/alias-index.json', sha256: sha(JSON.stringify(aliasIndex)) },
      },
      artifactRef: {
        path: 'data/artefacto.json',
        sha256: sha(JSON.stringify({ metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto: 100 }] })),
        itemsPointer: '/items',
      },
      consumers: overrides.consumers || [],
      ...overrides,
    };
    writeJson(path.join(repoDir, 'contracts'), 'ventas-row.json', contract);
    return { repoDir, contract, aliasIndex };
  }

  async function call(name, args) {
    return handleRequest(realRoot, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  }

  describe('field_resolve', () => {
    it('resuelve alias al canonico (DEC-32/42)', async () => {
      makeRepo110('mi-repo');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'Id' });
      expect(res.error).toBeUndefined();
      expect(res.result.isError).toBe(false);
      const body = JSON.parse(res.result.content[0].text);
      expect(body).toEqual({
        canonical: 'ID',
        type: 'string',
        required: true,
        contract: { id: 'ventas-row', version: '1.2.0' },
        aliasIndex: { path: 'data/alias-index.json', sha256: expect.any(String) },
      });
    });

    it('sin match -> null, isError:false', async () => {
      makeRepo110('mi-repo');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'noexiste' });
      expect(res.error).toBeUndefined();
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text)).toBeNull();
    });

    it('filtro contract exacto por id', async () => {
      makeRepo110('mi-repo');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id', contract: 'ventas-row' });
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text).canonical).toBe('ID');
    });

    it('filtro producer exacto por producerRef.repo', async () => {
      makeRepo110('mi-repo');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id', producer: 'mi-repo' });
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text).canonical).toBe('ID');
    });

    it('mas de un candidato -> FIELD_CONTRACT_AMBIGUOUS + candidates', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.mkdirpSync(path.join(repoDir, 'data'));
      const ai = { schemaVersion: '1.0.0', contractVersion: '1.2.0', fields: [{ canonical: 'ID', aliases: [], type: 'string', required: true }] };
      const aiHash = sha(JSON.stringify(ai));
      fs.writeFileSync(path.join(repoDir, 'data', 'alias-index.json'), JSON.stringify(ai), 'utf8');
      for (const id of ['venta-a', 'venta-b']) {
        fs.writeFileSync(path.join(repoDir, 'contracts', `${id}.json`), JSON.stringify({
          schemaVersion: '1.1.0', id, version: '1.2.0', title: 'V', kind: 'json',
          producers: ['mi-repo'],
          fields: { id: { pointer: '/id', required: true } },
          producerRef: { repo: 'mi-repo', path: 'data/artefacto.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/alias-index.json', sha256: aiHash } },
          artifactRef: { path: 'data/artefacto.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
          consumers: [],
        }), 'utf8');
      }
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.error).toBeUndefined();
      expect(res.result.isError).toBe(true);
      const body = JSON.parse(res.result.content[0].text);
      expect(body.error.code).toBe('FIELD_CONTRACT_AMBIGUOUS');
      expect(Array.isArray(body.error.candidates)).toBe(true);
      expect(body.error.candidates).toEqual(['venta-a', 'venta-b']);
    });

    it('aliasIndex ausente -> ALIAS_INDEX_MISSING', async () => {
      const { repoDir } = makeRepo110('mi-repo', {
        producerRef: { repo: 'mi-repo', path: 'data/artefacto.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: {} },
      });
      fs.mkdirpSync(path.join(repoDir, 'data'));
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('ALIAS_INDEX_MISSING');
    });

    it('aliasIndex JSON corrupto -> ALIAS_INDEX_INVALID', async () => {
      const { repoDir } = makeRepo110('mi-repo');
      fs.writeFileSync(path.join(repoDir, 'data', 'alias-index.json'), '{ no es json', 'utf8');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('ALIAS_INDEX_INVALID');
    });

    it('aliasIndex hash mismatch -> ALIAS_INDEX_HASH_MISMATCH', async () => {
      const { repoDir } = makeRepo110('mi-repo');
      const aiPath = path.join(repoDir, 'data', 'alias-index.json');
      fs.writeFileSync(aiPath, JSON.stringify({ schemaVersion: '1.0.0', fields: [] }), 'utf8');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('ALIAS_INDEX_HASH_MISMATCH');
    });

    it('REPO_MISSING cuando productor declarado no existe', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify({
        schemaVersion: '1.1.0', id: 'ventas-row', version: '1.2.0', title: 'Venta', kind: 'json',
        producers: ['no-existe'],
        fields: { id: { pointer: '/id', required: true } },
        producerRef: { repo: 'no-existe', path: 'data/artefacto.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/alias-index.json', sha256: '0'.repeat(64) } },
        artifactRef: { path: 'data/artefacto.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
        consumers: [],
      }), 'utf8');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('REPO_MISSING');
    });

    it('productor externo bajo root/projects/<repo> se resuelve', async () => {
      // producerRef.repo diferente a basename(project): se busca en root/projects/<repo>
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.mkdirpSync(path.join(realRoot, 'projects', 'ext-prod'));
      fs.mkdirpSync(path.join(realRoot, 'projects', 'ext-prod', 'data'));
      const ai = { schemaVersion: '1.0.0', contractVersion: '1.2.0', fields: [{ canonical: 'ID', aliases: [], type: 'string', required: true }] };
      fs.writeFileSync(path.join(realRoot, 'projects', 'ext-prod', 'data', 'alias-index.json'), JSON.stringify(ai), 'utf8');
      fs.writeFileSync(path.join(repoDir, 'contracts', 'ventas-row.json'), JSON.stringify({
        schemaVersion: '1.1.0', id: 'ventas-row', version: '1.2.0', title: 'Venta', kind: 'json',
        producers: ['ext-prod'],
        fields: { id: { pointer: '/id', required: true } },
        producerRef: { repo: 'ext-prod', path: 'data/artefacto.json', script: 's.js', contractVersionPointer: '/metadata/contract_version', aliasIndex: { path: 'data/alias-index.json', sha256: sha(JSON.stringify(ai)) } },
        artifactRef: { path: 'data/artefacto.json', sha256: '0'.repeat(64), itemsPointer: '/items' },
        consumers: [],
      }), 'utf8');
      const res = await call('field_resolve', { project: 'projects/mi-repo', field: 'id' });
      expect(res.error).toBeUndefined();
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text).canonical).toBe('ID');
    });

    it('field > 256 caracteres -> -32602', async () => {
      const res = await call('field_resolve', { field: 'a'.repeat(257) });
      expect(res.error.code).toBe(-32602);
    });

    it('project absoluto -> -32602', async () => {
      const res = await call('field_resolve', { field: 'id', project: '/etc/passwd' });
      expect(res.error.code).toBe(-32602);
    });

    it('project con .. -> -32602', async () => {
      const res = await call('field_resolve', { field: 'id', project: '../escape' });
      expect(res.error.code).toBe(-32602);
    });

    it('project unidad Windows C:x -> -32602', async () => {
      const res = await call('field_resolve', { field: 'id', project: 'C:x' });
      expect(res.error.code).toBe(-32602);
    });
  });

  describe('field_usages', () => {
    it('lee usage-index, filtra normalizado y por contrato, preserva orden', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      const usageIndex = {
        schemaVersion: '1.0.0', generatedBy: 'g360-cli/contracts-index@1', repo: 'mi-repo', roots: ['.'],
        contracts: [
          { id: 'contrato-a', version: '1.0.0', usages: [{ field: 'ID', matched: 'Id', file: 'a.js', line: 2 }, { field: 'MONTO', matched: 'monto', file: 'a.js', line: 5 }] },
          { id: 'contrato-b', version: '2.0.0', usages: [{ field: 'ID', matched: 'id', file: 'b.js', line: 1 }] },
        ],
      };
      fs.writeFileSync(path.join(repoDir, 'contracts', 'usage-index.json'), JSON.stringify(usageIndex), 'utf8');
      // filtro por campo normalizado ('id' == 'ID')
      let res = await call('field_usages', { field: 'id', project: 'projects/mi-repo' });
      expect(res.result.isError).toBe(false);
      let body = JSON.parse(res.result.content[0].text);
      expect(body.repo).toBe('mi-repo');
      expect(body.generatedBy).toBe('g360-cli/contracts-index@1');
      expect(body.contracts.length).toBe(2);
      expect(body.contracts[0].id).toBe('contrato-a');
      expect(body.contracts[0].usages.length).toBe(1); // solo ID
      expect(body.contracts[0].usages[0].field).toBe('ID');
      // filtro por contrato exacto
      res = await call('field_usages', { field: 'ID', project: 'projects/mi-repo', contract: 'contrato-b' });
      body = JSON.parse(res.result.content[0].text);
      expect(body.contracts.length).toBe(1);
      expect(body.contracts[0].id).toBe('contrato-b');
      expect(body.contracts[0].usages.length).toBe(1);
      // sin stale en respuesta
      expect(body.contracts[0].stale).toBeUndefined();
    });

    it('ausente -> USAGE_INDEX_MISSING', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      const res = await call('field_usages', { field: 'id', project: 'projects/mi-repo' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('USAGE_INDEX_MISSING');
    });

    it('JSON corrupto -> USAGE_INDEX_INVALID, sin crash', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'usage-index.json'), '{ no es json', 'utf8');
      const res = await call('field_usages', { field: 'id', project: 'projects/mi-repo' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('USAGE_INDEX_INVALID');
    });

    it('supera 5 MiB -> USAGE_INDEX_INVALID', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'usage-index.json'), JSON.stringify({ padding: 'x'.repeat(6 * 1024 * 1024) }), 'utf8');
      const res = await call('field_usages', { field: 'id', project: 'projects/mi-repo' });
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(res.result.content[0].text).error.code).toBe('USAGE_INDEX_INVALID');
    });

    it('no hace readdir/writeFile/rename sobre el repo (solo lee usage-index)', async () => {
      const repoDir = path.join(realRoot, 'projects', 'mi-repo');
      fs.mkdirpSync(path.join(repoDir, 'contracts'));
      fs.writeFileSync(path.join(repoDir, 'contracts', 'usage-index.json'), JSON.stringify({ schemaVersion: '1.0.0', contracts: [] }), 'utf8');
      const spy = { readdir: 0, writeFile: 0, rename: 0 };
      const orig = { readdir: fs.readdir.bind(fs), writeFile: fs.writeFile.bind(fs), rename: fs.rename.bind(fs) };
      fs.readdir = (...a) => { spy.readdir++; return orig.readdir(...a); };
      fs.writeFile = (...a) => { spy.writeFile++; return orig.writeFile(...a); };
      fs.rename = (...a) => { spy.rename++; return orig.rename(...a); };
      try {
        await call('field_usages', { field: 'id', project: 'projects/mi-repo' });
      } finally {
        fs.readdir = orig.readdir; fs.writeFile = orig.writeFile; fs.rename = orig.rename;
      }
      expect(spy.readdir).toBe(0);
      expect(spy.writeFile).toBe(0);
      expect(spy.rename).toBe(0);
    });
  });

  describe('contracts_check ecosystem', () => {
    it('ecosistema sano -> exit 0, payload con ecosystem relativa', async () => {
      const ecoRoot = path.join(realRoot, 'eco');
      const proj = path.join(ecoRoot, 'projects', 'g360-ventas-db');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      fs.writeFileSync(path.join(proj, 'contracts', 'ventas-row.json'), JSON.stringify({
        schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta', kind: 'json',
        schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
        samples: ['ventas-row.sample.json'], producers: ['g360-ventas-db'], consumers: [],
        dataVersionPointer: '/metadata/contract_version', status: 'active',
      }), 'utf8');
      fs.writeFileSync(path.join(proj, 'ventas-row.sample.json'), JSON.stringify({ id: 'v1', metadata: { contract_version: '5.0.0' } }), 'utf8');
      const res = await call('contracts_check', { ecosystem: 'eco' });
      expect(res.error).toBeUndefined();
      expect(res.result.isError).toBe(false);
      const body = JSON.parse(res.result.content[0].text);
      expect(body.exitCode).toBe(0);
      expect(body.ecosystem).toBe('eco');
      expect(body.summary.contracts).toBe(1);
      expect(body.contracts.some((c) => c.id === 'ventas-row')).toBe(true);
    });

    it('ecosistema con contrato roto -> exit 1, isError:false', async () => {
      const ecoRoot = path.join(realRoot, 'eco2');
      const proj = path.join(ecoRoot, 'projects', 'g360-ventas-db');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      fs.writeFileSync(path.join(proj, 'contracts', 'malo.json'), '{ no es json', 'utf8');
      const res = await call('contracts_check', { ecosystem: 'eco2' });
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text).exitCode).toBe(1);
    });

    it('ecosistema inexistente -> exit 2', async () => {
      const res = await call('contracts_check', { ecosystem: 'no-existe' });
      expect(res.result.isError).toBe(false);
      expect(JSON.parse(res.result.content[0].text).exitCode).toBe(2);
    });

    it('project + ecosystem -> -32602', async () => {
      const res = await call('contracts_check', { project: '.', ecosystem: 'eco' });
      expect(res.error.code).toBe(-32602);
    });

    it('ecosystem vacio -> -32602', async () => {
      const res = await call('contracts_check', { ecosystem: '' });
      expect(res.error.code).toBe(-32602);
    });

    it('ecosystem absoluto o .. -> -32602', async () => {
      const r1 = await call('contracts_check', { ecosystem: '/etc/passwd' });
      expect(r1.error.code).toBe(-32602);
      const r2 = await call('contracts_check', { ecosystem: '../escape' });
      expect(r2.error.code).toBe(-32602);
    });

    it('payload igual al de CLI con cwd=root y mismo catalog', async () => {
      const ecoRoot = path.join(realRoot, 'eco3');
      const proj = path.join(ecoRoot, 'projects', 'g360-ventas-db');
      fs.mkdirpSync(path.join(proj, 'contracts'));
      fs.writeFileSync(path.join(proj, 'contracts', 'ventas-row.json'), JSON.stringify({
        schemaVersion: '1.0.0', id: 'ventas-row', version: '5.0.0', title: 'Venta', kind: 'json',
        schema: { type: 'object' }, samples: [], producers: ['g360-ventas-db'], consumers: [], status: 'active',
      }), 'utf8');
      const res = await call('contracts_check', { ecosystem: 'eco3' });
      const mcpPayload = JSON.parse(res.result.content[0].text);
      // CLI equivalente
      const { checkContractsEcosystem, loadCatalog } = await import('./contracts-ecosystem.js');
      const direct = await checkContractsEcosystem({ root: ecoRoot, cwd: realRoot, strict: false, catalog: loadCatalog(), fs });
      expect(mcpPayload).toEqual(direct.payload);
      expect(mcpPayload.exitCode).toBe(direct.exitCode);
    });
  });

  describe('contracts_check ecosystem param invalidos', () => {
    it('tipos invalidos -> -32602', async () => {
      const r1 = await call('contracts_check', { ecosystem: 123 });
      expect(r1.error.code).toBe(-32602);
      const r2 = await call('contracts_check', { strict: 'si' });
      expect(r2.error.code).toBe(-32602);
    });
  });
});
