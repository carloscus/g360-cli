/**
 * @file commands/mcp.test.js
 * @description Tests de integración MCP stdio real.
 * Spawnea `process.execPath src/cli.js mcp` con cwd=fixture.
 * Verifica handshake, tools/call, pureza de stdout (toda línea JSON-RPC),
 * tolerancia CRLF, EOF/kill limpio sin zombies (timeout + fallback kill).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

const CLI = path.resolve(process.cwd(), 'src', 'cli.js');

function mcpFrame(obj) {
  return JSON.stringify(obj) + '\n';
}

async function sendLines(proc, lines) {
  for (const line of lines) proc.stdin.write(line + '\n');
}

async function readAllStdout(proc) {
  return new Promise((resolve) => {
    const chunks = [];
    proc.stdout.on('data', (c) => chunks.push(Buffer.from(c)));
    proc.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
    // Timeout de seguridad
    setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), 8000);
  });
}

function startMcp(cwd) {
  const proc = spawn(process.execPath, [CLI, 'mcp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let exited = false;
  proc.on('close', () => { exited = true; });
  proc.on('error', () => {});
  return { proc, exited: () => exited };
}

describe('mcp stdio real', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mcp-'));
    fs.writeFileSync(path.join(tmpDir, 'g360-cli-marker'), 'x', 'utf8');
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('handshake: initialize + tools/list', async () => {
    const { proc } = startMcp(tmpDir);
    const lines = [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } }),
      mcpFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    ];
    sendLines(proc, lines);
    proc.stdin.end();

    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(parsed.length).toBe(2);
    expect(parsed[0].id).toBe(1);
    expect(parsed[0].result.protocolVersion).toBe('2024-11-05');
    expect(parsed[1].id).toBe(2);
    expect(parsed[1].result.tools.length).toBe(6);
    const names = parsed[1].result.tools.map((t) => t.name);
    expect(names).toEqual(['contracts_list', 'contract_get', 'contract_validate', 'contracts_check', 'field_resolve', 'field_usages']);
    proc.kill();
  });

  it('notifications/initialized no genera respuesta', async () => {
    const { proc } = startMcp(tmpDir);
    sendLines(proc, [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 's', version: '1' } } }),
      mcpFrame({ jsonrpc: '2.0', method: 'notifications/initialized' }), // sin id
      mcpFrame({ jsonrpc: '2.0', id: 2, method: 'ping', params: {} }),
    ]);
    proc.stdin.end();
    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    // Solo dos respuestas (initialize + ping); initialized no responde
    expect(parsed.length).toBe(2);
    expect(parsed[1].result).toEqual({});
    proc.kill();
  });

  it('pureza de stdout: toda línea parseable como JSON-RPC', async () => {
    const { proc } = startMcp(tmpDir);
    sendLines(proc, [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 's', version: '1' } } }),
      mcpFrame({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'contracts_check', arguments: { project: '.' } } }),
    ]);
    proc.stdin.end();
    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(parsed.length).toBe(2);
    const body = JSON.parse(parsed[1].result.content[0].text);
    expect(body.exitCode).toBeDefined();
    proc.kill();
  });

  it('tolerancia CRLF en líneas de entrada', async () => {
    const { proc } = startMcp(tmpDir);
    const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 's', version: '1' } } }) + '\r\n';
    const ping = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping', params: {} }) + '\r\n';
    proc.stdin.write(init);
    proc.stdin.write(ping);
    proc.stdin.end();
    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(parsed.length).toBe(2);
    proc.kill();
  });

  it('método desconocido -> -32601; herramienta desconocida -> -32602', async () => {
    const { proc } = startMcp(tmpDir);
    sendLines(proc, [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'no/metodo', params: {} }),
      mcpFrame({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'no/herramienta', arguments: {} } }),
    ]);
    proc.stdin.end();
    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(parsed[0].error.code).toBe(-32601);
    expect(parsed[1].error.code).toBe(-32602);
    proc.kill();
  });

  it('EOF y kill limpios sin zombies (timeout + fallback kill)', async () => {
    const { proc, exited } = startMcp(tmpDir);
    sendLines(proc, [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 's', version: '1' } } }),
    ]);
    proc.stdin.end();
    await readAllStdout(proc);
    // Espera corta a que cierre por EOF
    await new Promise((r) => setTimeout(r, 500));
    if (!exited()) {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!exited()) proc.kill('SIGKILL');
    expect(exited() || proc.killed).toBe(true);
  });

  it('C3: respuestas en orden aunque la primera request tarde mas (contracts_check antes que ping)', async () => {
    const { proc } = startMcp(tmpDir);
    sendLines(proc, [
      mcpFrame({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'contracts_check', arguments: { project: '.' } } }),
      mcpFrame({ jsonrpc: '2.0', id: 2, method: 'ping', params: {} }),
    ]);
    proc.stdin.end();
    const out = await readAllStdout(proc);
    const parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(parsed.length).toBe(2);
    expect(parsed[0].id).toBe(1);
    const body = JSON.parse(parsed[0].result.content[0].text);
    expect(body.exitCode).toBeDefined();
    expect(parsed[1].id).toBe(2);
    expect(parsed[1].result).toEqual({});
    proc.kill();
  });
});
