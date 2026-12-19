/**
 * @file commands/mcp.js
 * @description Servidor stdio JSON-RPC 2.0 (NDJSON) para `g360 mcp`.
 * Lee líneas de stdin (readline, crlfDelay Infinity, tolera \r\n), responde por
 * stdout (solo frames del protocolo), logs a stderr.
 * Handler puro: src/lib/mcp-protocol.js.
 * Read-only: sin writes, sin spawn, sin timers, sin red.
 */

import { createInterface } from 'readline';
import fs from 'fs-extra';
import path from 'path';
import { handleRequest, parseLine } from '../lib/mcp-protocol.js';

let root = null;
/**
 * Cadena de promesas que serializa el procesamiento de líneas de stdin.
 * Garantiza que una línea se procesa completa antes de la siguiente (C3:
 * respuestas en orden, sin solapamiento).
 */
let lineChain = Promise.resolve();

/**
 * Escribe una línea atómica a stdout (solo protocolo).
 */
function stdoutFrame(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

/**
 * Log a stderr (nunca a stdout).
 */
function log(...args) {
  process.stderr.write(args.join(' ') + '\n');
}

/**
 * Ruta relativa POSIX al root (o ".").
 * @param {string} projectDir
 */
function relativePosix(projectDir) {
  const rel = path.relative(root, projectDir);
  return rel === '' ? '.' : rel.split(path.sep).join('/');
}

/**
 * Procesa una línea de entrada. El INICIO del procesamiento queda encadenado
 * en `lineChain` (no la IIFE suelta), de modo que una línea no empieza hasta
 * que la anterior terminó: respuestas en orden, sin concurrentes (E1).
 */
function processLine(line) {
  const inner = async () => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    if (Buffer.byteLength(trimmed) > 10 * 1024 * 1024) {
      stdoutFrame({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: línea supera 10 MB' } });
      return;
    }
    const parsed = parseLine(trimmed);
    if (!parsed.ok) {
      stdoutFrame(parsed.response);
      return;
    }
    const response = await handleRequest(root, parsed.request, log);
    if (response !== null) stdoutFrame(response);
  };
  lineChain = lineChain.then(() => inner()).catch(() => {});
}

export async function mcp() {
  root = null;
  let rl;

  try {
    root = fs.realpathSync(process.cwd());
  } catch (err) {
    log(`[mcp] error al resolver cwd: ${err.message}`);
    process.exitCode = 2;
    return;
  }
  log(`[mcp] servidor g360 MCP iniciado. root=${root}`);

  rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    processLine(line);
  });

  rl.on('close', () => {
    log('[mcp] stdin cerrado');
    // Esperar a que terminen las operaciones en vuelo, con timeout de seguridad.
    const fin = lineChain.then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
    void fin;
  });

  process.on('SIGINT', () => {
    log('[mcp] SIGINT recibida, saliendo');
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    log('[mcp] SIGTERM recibida, saliendo');
    process.exit(0);
  });
}
