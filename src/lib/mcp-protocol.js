/**
 * @file mcp-protocol.js
 * @description Handler JSON-RPC 2.0 puro para `g360 mcp` (fachada read-only).
 * Transporte stdio NDJSON (una línea por mensaje, UTF-8, tolera \r\n).
 * Sin dependencias nuevas. stdout = solo frames del protocolo; logs a stderr.
 *
 * Flujo: initialize -> (notifications/initialized sin respuesta) -> ping ->
 * tools/list -> tools/call. 6 herramientas read-only.
 *
 * Limites (E3/E4): linea de entrada max 10 MB; contract_validate data max 5 MB
 * serializado; project contenido en root=realpath(cwd) al arrancar.
 */

import fs from 'fs-extra';
import path from 'path';
import { checkProject, validateData, discoverContracts, containPath } from '../lib/contracts.js';
import { checkContractsEcosystem, loadCatalog } from './contracts-ecosystem.js';
import {
  resolveField,
  resolveAliasIndex,
  normalizeField,
  aliasIndexAmbiguous,
  isRepoNameValid,
} from './field-contracts.js';

const MAX_INPUT_LINE = 10 * 1024 * 1024; // 10 MB (E3)
const MAX_VALIDATE_DATA = 5 * 1024 * 1024; // 5 MB (E3)
const USAGE_INDEX_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB (DEC-40)
const CONTRACT_SCAN_CAP = 200; // cap de contratos escaneados en field_resolve (DEC-32)
const FIELD_MAX_LENGTH = 256;
const CONTRACT_MAX_LENGTH = 1024;
const PRODUCER_MAX_LENGTH = 1024;
const PROTOCOL_VERSION = '2024-11-05';
const DRIVE_RE = /^[A-Za-z]:/;
const NUL_RE = /\0/;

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
    description: 'Ejecuta `g360 contracts check` sobre un proyecto o un ecosistema. Read-only. exitCode informativo (el proceso nunca sale).',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
        strict: { type: 'boolean', description: 'Si true, falla también con hallazgos importantes.' },
        ecosystem: { type: 'string', description: 'Ruta de la raiz del ecosistema (relativa a cwd). Si se usa, project no debe ir.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'field_resolve',
    description: 'Resuelve un campo a su canonical/tipo/requerido usando el indice de alias del contrato 1.1.0. Read-only.',
    inputSchema: {
      type: 'object',
      required: ['field'],
      properties: {
        field: { type: 'string', maxLength: FIELD_MAX_LENGTH, description: 'Nombre o alias del campo a resolver.' },
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd; default cwd).' },
        contract: { type: 'string', maxLength: CONTRACT_MAX_LENGTH, description: 'id exacto del contrato (filtro opcional).' },
        producer: { type: 'string', maxLength: PRODUCER_MAX_LENGTH, description: 'producerRef.repo exacto (filtro opcional).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'field_usages',
    description: 'Lee solo contracts/usage-index.json de un proyecto y devuelve los usos de un campo. Read-only.',
    inputSchema: {
      type: 'object',
      required: ['field', 'project'],
      properties: {
        field: { type: 'string', maxLength: FIELD_MAX_LENGTH, description: 'Nombre del campo (se normaliza antes de comparar).' },
        project: { type: 'string', description: 'Ruta del proyecto (relativa a cwd). Requerido.' },
        contract: { type: 'string', description: 'id exacto del contrato para filtrar (opcional).' },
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
 * Valida que `value` sea una ruta relativa segura (no absoluta, sin '..',
 * sin unit de Windows, sin NUL). Devuelve null si es valida o un mensaje de
 * error si no lo es.
 * @param {string} value
 * @param {string} name
 * @returns {string|null}
 */
function validateRelativePath(value, name) {
  if (typeof value !== 'string') return `${name} debe ser string`;
  if (value === '') return `${name} no vacio`;
  if (NUL_RE.test(value)) return `${name} contiene NUL`;
  if (path.isAbsolute(value)) return `${name} debe ser relativo a cwd`;
  if (DRIVE_RE.test(value)) return `${name} no puede ser unidad de Windows`;
  const segments = value.split(/[/\\]/);
  if (segments.includes('..')) return `${name} no puede contener '..'`;
  return null;
}

/**
 * Resuelve `project` dentro de `root` exigiendo que exista, sea directorio,
 * no sea symlink/junction y quede contenido en root (DEC-41).
 * @param {string} root - realpath(cwd)
 * @param {string} project
 * @returns {{ok, projectDir, error}}
 */
function resolveContainedDir(root, project) {
  const err = validateRelativePath(project, 'project');
  if (err) return { ok: false, projectDir: null, error: err };
  const candidate = path.resolve(root, project);
  let stat;
  try { stat = fs.lstatSync(candidate); } catch { return { ok: false, projectDir: null, error: 'project no existe' }; }
  if (stat.isSymbolicLink()) return { ok: false, projectDir: null, error: 'project es symlink/junction' };
  if (!stat.isDirectory()) return { ok: false, projectDir: null, error: 'project no es directorio' };
  try {
    const real = fs.realpathSync(candidate);
    const rootReal = fs.realpathSync(root);
    const rel = path.relative(rootReal, real);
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
 * Construye un CallToolResult con error de dominio (isError:true).
 */
function domainToolResponse(id, payload) {
  return okResponse(id, {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError: true,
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
 * Mapea el mensaje de error de resolveAliasIndex a un codigo de dominio.
 * @param {string} errMsg
 * @returns {string}
 */
function mapAliasError(errMsg) {
  const m = String(errMsg || '');
  if (/no existe|ausente|path ausente|no se puede leer/i.test(m)) return 'ALIAS_INDEX_MISSING';
  if (/supera 1 MiB|too large/i.test(m)) return 'ALIAS_INDEX_TOO_LARGE';
  if (/no coincide|hash/i.test(m)) return 'ALIAS_INDEX_HASH_MISMATCH';
  return 'ALIAS_INDEX_INVALID';
}

/**
 * Lee un contrato JSON desde un archivo (tolerante a BOM, sin crash).
 * @param {string} filePath
 * @param {import('fs-extra').FS} fsf
 * @returns {object|null}
 */
async function readContractJson(filePath, fsf) {
  try {
    const raw = await fsf.readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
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
        serverInfo: { name: 'g360', version: '3.0.0' },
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
            if (args.ecosystem !== undefined && typeof args.ecosystem !== 'string') return errResponse(id, -32602, 'ecosystem debe ser string');
            if (args.strict !== undefined && typeof args.strict !== 'boolean') return errResponse(id, -32602, 'strict debe ser boolean');
            if (args.project !== undefined && typeof args.project !== 'string') return errResponse(id, -32602, 'project debe ser string');
            if (typeof args.ecosystem === 'string' && args.ecosystem === '') return errResponse(id, -32602, 'ecosystem no vacio');
            const hasEcosystem = typeof args.ecosystem === 'string' && args.ecosystem !== '';
            const hasProject = typeof args.project === 'string' && args.project !== '';
            if (hasEcosystem && hasProject) {
              return errResponse(id, -32602, 'project y ecosystem son mutuamente excluyentes');
            }
            if (hasEcosystem) {
              const err = validateRelativePath(args.ecosystem, 'ecosystem');
              if (err) return errResponse(id, -32602, err);
              const resolvedEcosystem = path.resolve(root, args.ecosystem);
              // Contencion: no symlink y contenido en root (DEC-41).
              let ecoStat;
              try { ecoStat = fs.lstatSync(resolvedEcosystem); } catch {
                // inexistente -> delegar a checkContractsEcosystem (mismo payload de error, exitCode 2)
                const result = await checkContractsEcosystem({
                  root: resolvedEcosystem,
                  cwd: root,
                  strict: !!args.strict,
                  catalog: loadCatalog(),
                  fs,
                });
                return okToolResponse(id, result.payload);
              }
              if (ecoStat.isSymbolicLink()) return errResponse(id, -32602, 'ecosystem es symlink/junction');
              if (!ecoStat.isDirectory()) return errResponse(id, -32602, 'ecosystem no es directorio');
              try {
                const realEco = fs.realpathSync(resolvedEcosystem);
                const rootReal = fs.realpathSync(root);
                const rel = path.relative(rootReal, realEco);
                if (rel.startsWith('..') || path.isAbsolute(rel)) {
                  return errResponse(id, -32602, 'ecosystem escapa de cwd');
                }
              } catch {
                return errResponse(id, -32602, 'ecosystem no resoluble');
              }
              const result = await checkContractsEcosystem({
                root: resolvedEcosystem,
                cwd: root,
                strict: !!args.strict,
                catalog: loadCatalog(),
                fs,
              });
              return okToolResponse(id, result.payload);
            }
            // Sin ecosystem -> comportamiento local con catalogo real (DEC-27/DEC-39).
            const proj = resolveProject(root, args && args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);
            const result = await checkProject(proj.projectDir, { strict: !!args.strict, catalog: loadCatalog() }, fs);
            return okToolResponse(id, {
              schemaVersion: '1.0.0',
              exitCode: result.exitCode,
              project: relativePosixMCP(root, proj.projectDir),
              contracts: result.contracts,
              findings: result.findings,
              summary: result.summary,
            });
          }
          case 'field_resolve': {
            if (typeof args.field !== 'string') return errResponse(id, -32602, 'arguments.field requerido');
            if (args.field.length > FIELD_MAX_LENGTH) return errResponse(id, -32602, 'field supera 256 caracteres');
            if (args.contract !== undefined && typeof args.contract !== 'string') return errResponse(id, -32602, 'contract debe ser string');
            if (typeof args.contract === 'string' && args.contract.length > CONTRACT_MAX_LENGTH) return errResponse(id, -32602, 'contract supera 1024 caracteres');
            if (args.producer !== undefined && typeof args.producer !== 'string') return errResponse(id, -32602, 'producer debe ser string');
            if (typeof args.producer === 'string' && args.producer.length > PRODUCER_MAX_LENGTH) return errResponse(id, -32602, 'producer supera 1024 caracteres');

            const proj = args.project === undefined || args.project === null
              ? { ok: true, projectDir: root, error: null }
              : resolveContainedDir(root, args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);

            const discovery = await discoverContracts(proj.projectDir, fs);
            // Cap de contratos escaneados (DEC-32).
            const files = discovery.files.slice(0, CONTRACT_SCAN_CAP);
            const candidates = [];
            for (const file of files) {
              const contract = await readContractJson(file, fs);
              if (!contract) continue; // omitir no parseables (DEC-36)
              if (contract.schemaVersion !== '1.1.0') continue;
              if (args.contract !== undefined && contract.id !== args.contract) continue;
              if (args.producer !== undefined) {
                const pr = contract.producerRef;
                if (!(pr && typeof pr === 'object' && pr.repo === args.producer)) continue;
              }
              candidates.push({ contract, file });
            }
            // Orden determinista por id, version, archivo.
            candidates.sort((a, b) =>
              cmpStr(String(a.contract.id || ''), String(b.contract.id || ''))
              || cmpStr(String(a.contract.version || ''), String(b.contract.version || ''))
              || cmpStr(a.file, b.file)
            );

            if (candidates.length === 0) {
              return okToolResponse(id, null);
            }
            if (candidates.length > 1) {
              return domainToolResponse(id, {
                error: { code: 'FIELD_CONTRACT_AMBIGUOUS', message: `varios contratos candidatos para el campo: ${args.field}`, candidates: candidates.map((c) => c.contract.id) },
              });
            }

            const { contract } = candidates[0];
            const producerRef = contract.producerRef;
            if (!(producerRef && typeof producerRef === 'object')) {
              return domainToolResponse(id, { error: { code: 'REPO_MISSING', message: 'producerRef ausente en el contrato candidato' } });
            }
            const producerRepo = producerRef.repo;
            if (!isRepoNameValid(producerRepo)) {
              return domainToolResponse(id, { error: { code: 'REPO_MISSING', message: `nombre de repo productor invalido: ${producerRepo}` } });
            }
            let producerDir;
            if (producerRepo === path.basename(proj.projectDir)) {
              producerDir = proj.projectDir;
            } else {
              const projectsDir = path.join(root, 'projects');
              let hasProjects;
              try { hasProjects = await fs.pathExists(projectsDir); } catch { hasProjects = false; }
              const byProjects = path.join(projectsDir, producerRepo);
              const byRoot = path.join(root, producerRepo);
              producerDir = (hasProjects && (await fs.pathExists(byProjects))) ? byProjects : byRoot;
            }
            // Validar contenido en root y existencia.
            const contained = containPath(root, producerDir, fs);
            if (!contained.ok) {
              return domainToolResponse(id, { error: { code: 'REPO_MISSING', message: `repo productor fuera del root: ${producerRepo}` } });
            }
            let producerExists;
            try { producerExists = await fs.pathExists(producerDir); } catch { producerExists = false; }
            if (!producerExists) {
              return domainToolResponse(id, { error: { code: 'REPO_MISSING', message: `repo productor no existe: ${producerRepo}` } });
            }

            // Leer indice de alias del productor.
            const aliasIndexRef = (producerRef.aliasIndex && typeof producerRef.aliasIndex === 'object') ? producerRef.aliasIndex : undefined;
            if (!aliasIndexRef || !aliasIndexRef.path) {
              return domainToolResponse(id, { error: { code: 'ALIAS_INDEX_MISSING', message: 'producerRef.aliasIndex.path ausente' } });
            }
            const resolved = await resolveAliasIndex(producerDir, aliasIndexRef, fs);
            if (!resolved.ok) {
              return domainToolResponse(id, { error: { code: mapAliasError(resolved.error), message: resolved.error } });
            }
            // Colisiones del indice de alias (DEC-10).
            if (aliasIndexAmbiguous(resolved.aliasIndex).ambiguous) {
              return domainToolResponse(id, { error: { code: 'ALIAS_INDEX_AMBIGUOUS', message: 'indice de alias ambiguo (canonicos/alias colisionan tras normalizar)' } });
            }

            const match = resolveField(resolved.aliasIndex, args.field);
            const sha256 = (aliasIndexRef.sha256 && /^[a-f0-9]{64}$/.test(aliasIndexRef.sha256)) ? aliasIndexRef.sha256 : null;
            if (!match) {
              return okToolResponse(id, null);
            }
            return okToolResponse(id, {
              canonical: match.canonical,
              type: match.type,
              required: match.required,
              contract: { id: contract.id, version: contract.version },
              aliasIndex: { path: aliasIndexRef.path, sha256 },
            });
          }
          case 'field_usages': {
            if (typeof args.field !== 'string') return errResponse(id, -32602, 'arguments.field requerido');
            if (args.field.length > FIELD_MAX_LENGTH) return errResponse(id, -32602, 'field supera 256 caracteres');
            if (typeof args.project !== 'string' || args.project === '') return errResponse(id, -32602, 'arguments.project requerido');
            if (args.contract !== undefined && typeof args.contract !== 'string') return errResponse(id, -32602, 'contract debe ser string');
            if (typeof args.contract === 'string' && args.contract.length > CONTRACT_MAX_LENGTH) return errResponse(id, -32602, 'contract supera 1024 caracteres');

            const proj = resolveContainedDir(root, args.project);
            if (!proj.ok) return errResponse(id, -32602, proj.error);

            const usagePath = path.join(proj.projectDir, 'contracts', 'usage-index.json');
            // lstat anti-symlink (DEC-40).
            let usageIsLink;
            try { usageIsLink = fs.lstatSync(usagePath).isSymbolicLink(); } catch { usageIsLink = false; }
            let usageExists;
            try { usageExists = await fs.pathExists(usagePath); } catch { usageExists = false; }
            if (!usageExists) {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_MISSING', message: `usage-index.json ausente en ${path.relative(root, proj.projectDir) || '.'}` } });
            }
            if (usageIsLink) {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_INVALID', message: 'usage-index.json es symlink/junction' } });
            }
            // stat-before-read con tope 5 MiB (DEC-40).
            let stat;
            try { stat = await fs.stat(usagePath); } catch {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_INVALID', message: 'no se puede stat usage-index.json' } });
            }
            if (stat.size > USAGE_INDEX_MAX_BYTES) {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_INVALID', message: `usage-index.json supera 5 MiB (${stat.size} bytes)` } });
            }
            let raw;
            try { raw = await fs.readFile(usagePath, 'utf8'); } catch {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_INVALID', message: 'no se puede leer usage-index.json' } });
            }
            let usageIndex;
            try { usageIndex = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch {
              return domainToolResponse(id, { error: { code: 'USAGE_INDEX_INVALID', message: 'usage-index.json JSON corrupto' } });
            }

            const normalizedField = normalizeField(args.field);
            const contractResults = [];
            for (const cc of (Array.isArray(usageIndex.contracts) ? usageIndex.contracts : [])) {
              if (args.contract !== undefined && cc.id !== args.contract) continue;
              const usages = (Array.isArray(cc.usages) ? cc.usages : []).filter((u) => normalizeField(u.field) === normalizedField);
              contractResults.push({ id: cc.id, version: cc.version, usages });
            }
            return okToolResponse(id, {
              repo: path.basename(proj.projectDir),
              generatedBy: 'g360-cli/contracts-index@1',
              contracts: contractResults,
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

function cmpStr(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
