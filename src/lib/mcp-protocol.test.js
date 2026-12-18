/**
 * @file mcp-protocol.test.js
 * @description Tests unitarios del handler JSON-RPC puro (src/lib/mcp-protocol.js).
 * Sin red, sin stdio real: se invoca handleRequest / parseLine directamente.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { handleRequest, parseLine } from './mcp-protocol.js';

const ROOT = '/tmp/g360-mcp-root';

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

  it('tools/list devuelve exactamente 4 tools con inputSchema', async () => {
    const res = await req(ROOT, 'tools/list', {});
    const tools = res.result.tools;
    expect(tools.length).toBe(4);
    const names = tools.map((t) => t.name);
    expect(names).toContain('contracts_list');
    expect(names).toContain('contract_get');
    expect(names).toContain('contract_validate');
    expect(names).toContain('contracts_check');
    for (const t of tools) {
      expect(t.inputSchema).toHaveProperty('type', 'object');
    }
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
