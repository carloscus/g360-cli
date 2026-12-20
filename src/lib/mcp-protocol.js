/**
 * @file mcp-protocol.js
 * @description Handler JSON-RPC 2.0 puro para `g360 mcp` (fachada read-only).
 * Transporte stdio NDJSON (una línea por mensaje, UTF-8, tolera \r\n).
 * Sin dependencias nuevas. stdout = solo frames del protocolo; logs a stderr.
 *
 * Flujo: initialize -> (notifications/initialized sin respuesta) -> ping ->
 * tools/list -> tools/call. 4 herramientas read-only.
 *
 * Limites (E3/E4): linea de entrada max 10 MB; contract_validate data max 5 MB
 * serializado; project contenido en root=realpath(cwd) al arrancar.
 */

import fs from 'fs-extra';
import path from 'path';
import { checkProject, validateData, discoverContracts, containPath } from '../lib/contracts.js';

const MAX_INPUT_LINE = 10 * 1024 * 1024; // 10 MB (E3)
const MAX_VALIDATE_DATA = 5 * 1024 * 1024; // 5 MB (E3)
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'contracts_list',
    description: 'Lista contratos descubiertos en un proyecto (id, version, producers, consumers, status). Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'contract_get',
    description: 'Devuelve el envelope de un contrato + estado de samples y schemaRef resuelto (sin el schema completo si es enorme).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Identificador kebab-case del contrato.' },
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'contract_validate',
    description: 'Valida un dato (cualquier JSON) contra un contrato en memoria. Read-only.',
    inputSchema: {
      type: 'object',
      required: ['id', 'data'],
      properties: {
        id: { type: 'string', description: 'Identificador kebab-case del contrato.' },
        data: { description: 'Dato JSON a validar (objeto, array o primitivo).' },
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'contracts_check',
    description: 'Ejecuta `g360 contracts check --json` sobre un proyecto. Read-only. exitCode informativo (el proceso nunca sale).',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
        strict: { type: 'boolean', description: 'Si true, falla también con hallazgos importantes.' },
      },
      additionalProperties: false,
    },
  },
];

/**
 * Resuelve y contiene el proyecto dentro de root.
 * @param {string} root - realpath(cwd)
 * @param {string|undefined} project
 * @returns {{ok, projectDir, error}}
 */
function resolveProject(root, project) {
  if (!project) return { ok: true, projectDir: root, error: null };
  if (path.isAbsolute(project)) return { ok: false, projectDir: null, error: 'project debe ser relativo a cwd' };
  const candidate = path.resolve(root, project);
  // Contencion: verificar que el ancestro existente este dentro de root.
  // Permitir rutas que aun no existen (checkProject reportara exitCode 2).
  let ancestro = candidate;
  while (ancestro !== root && !fs.existsSync(ancestro)) {
    ancestro = path.dirname(ancestro);
  }
  try {
    const realAncestro = fs.realpathSync(ancestro);
    const rootReal = fs.realpathSync(root);
    const rel = path.relative(rootReal, realAncestro);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, projectDir: null, error: 'project escapa de cwd' };
    }
  } catch {
    return { ok: false, projectDir: null, error: 'project no resoluble' };
  }
  return { ok: true, projectDir: candidate, error: null };
}

/**
 * Ruta relativa POSIX al root (o ".") para salida estable (W1/E10).
 * @param {string} root - realpath(cwd)
 * @param {string} projectDir
 */
function relativePosixMCP(root, projectDir) {
  const rel = path.relative(root, projectDir);
  return rel === '' ? '.' : rel.split(path.sep).join('/');
}

/**
 * Construye respuesta de éxito JSON-RPC.
 */
function okResponse(id, result) {
  return { jsonrpc: '2.0', id, result };
}

/**
 * Construye un CallToolResult de MCP (E2): el result de tools/call es
 * { content: [{ type: 'text', text: <json-string> }], isError: false }.
 */
function okToolResponse(id, payload) {
  return okResponse(id, {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError: false,
  });
}

/**
 * Construye respuesta de error JSON-RPC.
 */
function errResponse(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id, error: err };
}

/**
 * Capa de parseo de una línea de entrada (stdio). Devuelve la respuesta -32700
 * si la línea no es JSON válida, o el request parseado si lo es.
 * @param {string} line
 * @returns {{ok, request, response?}}
 */
export function parseLine(line) {
  const trimmed = (line || '').trim();
  if (trimmed === '') return { ok: true, request: null };
  let request;
  try {
    request = JSON.parse(trimmed);
  } catch {
    return { ok: false, request: null, response: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } } };
  }
  return { ok: true, request };
}

/**
 * Handler puro: recibe un objeto request ya parseado y devuelve el objeto response
 * (o null si es notificación sin respuesta).
 * @param {object} root - realpath(cwd) fijado al arrancar
 * @param {object} request
 * @param {function} [log] - callback opcional de log (escribe a stderr)
 * @returns {Promise<object|null>}
 */
export async function handleRequest(root, request, log) {
  const { jsonrpc, method, params, id } = request || {};

  // Parse error: id null (no se pudo parsear) -> -32700
  if (jsonrpc !== '2.0' && id === null && method === undefined) {
    return errResponse(null, -32700, 'Parse error');
  }

  // Notificación: sin id -> no respuesta (procesar efectos si aplica)
  if (id === undefined) {
    if (method === 'notifications/initialized') return null;
    // Otras notificaciones: aceptar sin respuesta
    return null;
  }

  // Validar jsonrpc
  if (jsonrpc !== '2.0') {
    return errResponse(id, -32600, 'Invalid Request');
  }

  switch (method) {
    case 'initialize': {
      const clientVersion = (params && params.protocolVersion) || PROTOCOL_VERSION;
      // E2: responder siempre la version soportada del servidor. Si el cliente
      // anuncia otra, se loguea a stderr y se continua (no se rechaza).
      if (clientVersion && clientVersion !== PROTOCOL_VERSION) {
        log?.(`[mcp] cliente anuncio protocolVersion=${clientVersion}, servidor responde ${PROTOCOL_VERSION}`);
      }
      return okResponse(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'g360', version: '2.7.0' },
        instructions: 'g360 contracts MCP read-only facade. JSON-RPC 2.0 over stdio NDJSON.',
      });
    }
    case 'ping':
      return okResponse(id, {});
    case 'notifications/initialized':
      return null;
    case 'tools/list':
      return okResponse(id, { tools: TOOLS });
    case 'tools/call': {
      if (!params || typeof params.name !== 'string') {
        return errResponse(id, -32602, 'params.name requerido');
      }
      const { name, arguments: args = {} } = params;
      try {
        switch (name) {
          case 'contracts_list': {
            const proj = resolveProject(root, args && args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);
            const discovery = await discoverContracts(proj.projectDir, fs);
            const contracts = [];
            for (const file of discovery.files) {
              let contract;
              try { contract = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { continue; }
              contracts.push({ id: contract.id, version: contract.version, producers: contract.producers, consumers: contract.consumers, status: 'ok' });
            }
            return okToolResponse(id, { contracts });
          }
          case 'contract_get': {
            if (!args || typeof args.id !== 'string') return errResponse(id, -32602, 'arguments.id requerido');
            const proj = resolveProject(root, args && args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);
            const discovery = await discoverContracts(proj.projectDir, fs);
            let envelope = null;
            let samplesStatus = [];
            let schemaRef = null;
            let schemaBytes = 0;
            for (const file of discovery.files) {
              const raw = await fs.readFile(file, 'utf8');
              let contract;
              try { contract = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { continue; }
              if (contract.id === args.id) {
                envelope = contract;
                // samples con contención (C4/W2)
                for (const s of contract.samples || []) {
                  const contained = containPath(proj.projectDir, s, fs);
                  let exists = false;
                  if (contained.ok) {
                    try { exists = await fs.pathExists(contained.realPath); } catch { exists = false; }
                  }
                  samplesStatus.push({ file: s, exists, contained: contained.ok });
                }
                // schemaRef resuelto con contención; fuera del root -> no incluir, reportar error de path (C4/W2)
                if (contract.schemaRef) {
                  const contained = containPath(proj.projectDir, contract.schemaRef, fs);
                  if (contained.ok) {
                    schemaRef = contract.schemaRef;
                    try { schemaBytes = (await fs.stat(contained.realPath)).size; } catch { schemaBytes = 0; }
                  } else {
                    samplesStatus.push({ file: contract.schemaRef, exists: false, contained: false, error: 'schemaRef escapa del proyecto (PATH_ESCAPE)' });
                  }
                }
                break;
              }
            }
            if (!envelope) return errResponse(id, -32602, `contrato no encontrado: ${args.id}`);
            return okToolResponse(id, {
              contract: { id: envelope.id, version: envelope.version, title: envelope.title, producers: envelope.producers, consumers: envelope.consumers, status: envelope.status },
              schemaRef,
              schemaBytes,
              samples: samplesStatus,
            });
          }
          case 'contract_validate': {
            if (!args || typeof args.id !== 'string') return errResponse(id, -32602, 'arguments.id requerido');
            if (args.data === undefined) return errResponse(id, -32602, 'arguments.data requerido');
            const serialized = JSON.stringify(args.data);
            if (Buffer.byteLength(serialized) > MAX_VALIDATE_DATA) return errResponse(id, -32602, 'data supera 5 MB');
            const proj = resolveProject(root, args && args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);
            // Existencia del contrato con discoverContracts (una sola lectura, W3)
            const discovery = await discoverContracts(proj.projectDir, fs);
            let existe = false;
            for (const file of discovery.files) {
              let contract;
              try { contract = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { continue; }
              if (contract.id === args.id) { existe = true; break; }
            }
            if (!existe) return errResponse(id, -32602, `contrato no encontrado: ${args.id}`); // E11
            const result = await validateData(proj.projectDir, args.id, args.data, fs, { repos: {} });
            return okToolResponse(id, { valid: result.valid, errors: result.errors, contract: result.contract || { id: args.id } });
          }
          case 'contracts_check': {
            const proj = resolveProject(root, args && args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);
            const result = await checkProject(proj.projectDir, { strict: !!args.strict, catalog: { repos: {} } }, fs);
            return okToolResponse(id, {
              schemaVersion: '1.0.0',
              exitCode: result.exitCode,
              project: relativePosixMCP(root, proj.projectDir),
              contracts: result.contracts,
              findings: result.findings,
              summary: result.summary,
            });
          }
          default:
            return errResponse(id, -32602, `herramienta desconocida: ${name}`);
        }
      } catch (err) {
        return errResponse(id, -32603, `Error interno: ${err.message}`);
      }
    }
    default:
      return errResponse(id, -32601, `Método desconocido: ${method}`);
  }
}

/**
 * Descubre contratos (reutiliza discoverContracts de contracts.js; evita
 * volver a correr checkProject completo, W3).
 */
