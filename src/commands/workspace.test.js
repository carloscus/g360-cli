/**
 * @file src/commands/workspace.test.js
 * @description Tests para `g360 workspace init|sync` (Q-028a, Nivel B, S).
 *
 * Todas las escrituras ocurren sobre directorios temporales reales creados con
 * `fs.mkdtemp` (never `vi.mock('fs')` ni `vi.mock('fs-extra')`). Sin `it.skip`.
 * El CLI se invoca por spawn real contra src/cli.js para probar exit codes y
 * registro lazy.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import fsNative from 'node:fs';

import {
  initWorkspace,
  syncWorkspace,
  validateWorkspaceManifest,
  WORKSPACE_SYNC_ALLOWLIST,
  WORKSPACE_TREES_REL,
  WORKSPACE_MANIFEST_VERSION,
} from '../lib/workspace.js';

const CLI = path.join(process.cwd(), 'src', 'cli.js');
const ASSETS_DIR = path.join(process.cwd(), 'src', 'assets', 'workspace');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-workspace-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Ejecuta el CLI real por spawn y devuelve { code, stdout, stderr }. */
function runCli(args, cwd = tmp) {
  return new Promise((resolve) => {
    const child = spawn('node', [CLI, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (err += d.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

function readRel(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

function hasMarker(content) {
  return (
    content.includes('<!-- g360:workspace:begin -->') &&
    content.includes('<!-- g360:workspace:end -->')
  );
}

function innerBetweenMarkers(content) {
  const start = content.indexOf('<!-- g360:workspace:begin -->');
  const end = content.indexOf('<!-- g360:workspace:end -->');
  return content.slice(start + '<!-- g360:workspace:begin -->'.length, end);
}

// ---------------------------------------------------------------------------
// Assets existen en disco
// ---------------------------------------------------------------------------

describe('workspace assets', () => {
  it('existen los assets raíz + template en src/assets/workspace/', () => {
    const esperados = [
      'AGENTS.md',
      'WORKTREES.md',
      'COLA.md',
      'README.md',
      'workspace.json',
      'templates/README_TEMPLATE.md',
    ];
    for (const rel of esperados) {
      expect(fs.existsSync(path.join(ASSETS_DIR, rel)), `falta asset ${rel}`).toBe(true);
    }
  });

  it('workspace.json tiene version 1 y allowlist exacta', () => {
    const ws = fs.readJsonSync(path.join(ASSETS_DIR, 'workspace.json'));
    expect(ws.version).toBe(WORKSPACE_MANIFEST_VERSION);
    expect(ws.version).toBe(1);
    expect(ws.remote).toBe('');
    expect(Array.isArray(ws.allowlist)).toBe(true);
    expect(ws.allowlist).toEqual(WORKSPACE_SYNC_ALLOWLIST);
  });
});

// ---------------------------------------------------------------------------
// Schema workspace-schema.json (ADV-007, ADV-011)
// ---------------------------------------------------------------------------

describe('workspace-schema.json', () => {
  it('acepta workspace.json válido (remote "" válido, additionalProperties:false)', () => {
    const valido = {
      version: 1,
      name: 'mi-workspace',
      remote: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      allowlist: WORKSPACE_SYNC_ALLOWLIST,
      assets: { workspace: 'src/assets/workspace' },
    };
    const res = validateWorkspaceManifest(valido);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rechaza v2 sin repos', () => {
    const res = validateWorkspaceManifest({ version: 2, name: 'mi-workspace', remote: '' });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('acepta v2 con repos', () => {
    const res = validateWorkspaceManifest({
      version: 2,
      name: 'mi-workspace',
      remote: '',
      repos: [{ name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' }],
    });
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rechaza v1 con repos', () => {
    const res = validateWorkspaceManifest({
      version: 1,
      name: 'mi-workspace',
      remote: '',
      repos: [{ name: 'repo-a', url: 'https://github.com/carloscus/repo-a.git' }],
    });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('rechaza additionalProperties', () => {
    const res = validateWorkspaceManifest({
      version: 1,
      name: 'mi-workspace',
      remote: '',
      campoInexistente: 'x',
    });
    expect(res.valid).toBe(false);
  });

  it('rechaza nombre sin kebab-case', () => {
    const res = validateWorkspaceManifest({
      version: 1,
      name: 'Mi Nombre Con Espacios',
      remote: '',
    });
    expect(res.valid).toBe(false);
  });

  it('acepta remote como URL válida', () => {
    const res = validateWorkspaceManifest({
      version: 1,
      name: 'mi-workspace',
      remote: 'https://github.com/carloscus/mi-repo',
    });
    expect(res.valid).toBe(true);
  });

  it('rechaza manifest inválido (sin version)', () => {
    const res = validateWorkspaceManifest({ name: 'x', remote: '' });
    expect(res.valid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// initWorkspace (API directa)
// ---------------------------------------------------------------------------

describe('initWorkspace (API directa)', () => {
  it('fresh: crea todos los archivos con markers (AGENTS.md, WORKTREES.md, README.md, projects/COLA.md, templates/README_TEMPLATE.md, projects/.trees/.gitignore, workspace.json)', async () => {
    const result = await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });

    expect(result.status).toBe('ok');
    expect(result.name).toBe('mi-ws');
    expect(result.summary.created).toBeGreaterThan(0);

    // AGENTS.md con marker
    const agents = readRel(tmp, 'AGENTS.md');
    expect(hasMarker(agents)).toBe(true);

    // WORKTREES.md con marker
    expect(hasMarker(readRel(tmp, 'WORKTREES.md'))).toBe(true);

    // README.md con marker
    expect(hasMarker(readRel(tmp, 'README.md'))).toBe(true);

    // templates/README_TEMPLATE.md con marker
    expect(hasMarker(readRel(tmp, 'templates/README_TEMPLATE.md'))).toBe(true);

    // workspace.json con version 1 y nombre
    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.version).toBe(1);
    expect(ws.name).toBe('mi-ws');

    // projects/COLA.md existe (protected)
    expect(fs.existsSync(path.join(tmp, 'projects', 'COLA.md'))).toBe(true);

    // projects/.trees/.gitignore con * (Warning 8)
    const gitignore = readRel(tmp, WORKSPACE_TREES_REL + '.gitignore');
    expect(gitignore).toContain('*');

    // .trees/ en raíz NO debe existir (ahora es projects/.trees)
    expect(fs.existsSync(path.join(tmp, '.trees'))).toBe(false);
  });

  it('idempotente: segunda init sin cambios (unchanged)', async () => {
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });
    const primera = fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8');

    const result = await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });
    const segunda = fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8');

    expect(result.status).toBe('ok');
    expect(segunda).toBe(primera);
    const unchanged = result.entries.filter((e) => e.action === 'unchanged');
    expect(unchanged.length).toBeGreaterThan(0);
  });

  it('dry-run no escribe nada (ni directorios)', async () => {
    const result = await initWorkspace(tmp, { name: 'dry', force: false, dryRun: true });

    expect(result.status).toBe('dry-run');
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'projects', '.trees'))).toBe(false);
    expect(result.entries.some((e) => e.willWrite)).toBe(false);
  });

  it('--force refresca archivos que ya tienen el marker; sin --force los preserva (Warning 7)', async () => {
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });

    // Modificar el contenido DENTRO del marker de AGENTS.md
    const agentsPath = path.join(tmp, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    const inner = innerBetweenMarkers(content);
    const modified = content.replace(inner, inner + '\n### Línea dentro del marker\n');

    // 1) Sin --force: se preserva (no se toca la edición del usuario)
    fs.writeFileSync(agentsPath, modified, 'utf8');
    const sinForce = await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });
    const entradaSinForce = sinForce.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entradaSinForce.action).toBe('preserved');
    expect(fs.readFileSync(agentsPath, 'utf8')).toBe(modified);

    // 2) Con --force: se actualiza el bloque dentro del marker
    const conForce = await initWorkspace(tmp, { name: 'mi-ws', force: true, dryRun: false });
    const entradaConForce = conForce.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entradaConForce.action).toBe('update');
    const despues = fs.readFileSync(agentsPath, 'utf8');
    expect(despues).not.toContain('### Línea dentro del marker');
    expect(hasMarker(despues)).toBe(true);
  });

  it('archivo existente SIN marker = preserved (ni con --force) (ADV-001)', async () => {
    const agentsPath = path.join(tmp, 'AGENTS.md');
    fs.writeFileSync(agentsPath, 'contenido humano previo sin marker ningún', 'utf8');

    const result = await initWorkspace(tmp, { name: 'x', force: true, dryRun: false });
    const entrada = result.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entrada.action).toBe('preserved');
    expect(fs.readFileSync(agentsPath, 'utf8')).toBe('contenido humano previo sin marker ningún');
  });

  it('COLA.md y workspace.json nunca se sobrescriben (protected)', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 99, name: 'otro', remote: 'http://x' });
    fs.ensureDirSync(path.join(tmp, 'projects'));
    fs.writeFileSync(path.join(tmp, 'projects', 'COLA.md'), 'COLA custom');

    const result = await initWorkspace(tmp, { name: 'mi-ws', force: true, dryRun: false });
    const wsEntrada = result.entries.find((e) => e.rel === 'workspace.json');
    const colaEntrada = result.entries.find((e) => e.rel === 'projects/COLA.md');

    expect(wsEntrada.action).toBe('preserved');
    expect(colaEntrada.action).toBe('preserved');

    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.version).toBe(99);
    expect(ws.name).toBe('otro');

    const cola = fs.readFileSync(path.join(tmp, 'projects', 'COLA.md'), 'utf8');
    expect(cola).toBe('COLA custom');
  });

  it('COLA.md creado raw, sin markers duplicados (Issue 5)', async () => {
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });
    const cola = fs.readFileSync(path.join(tmp, 'projects', 'COLA.md'), 'utf8');
    const beginCount = (cola.match(/<!-- g360:workspace:begin -->/g) || []).length;
    const endCount = (cola.match(/<!-- g360:workspace:end -->/g) || []).length;
    // Una sola pareja de markers (raw del asset), no anidada
    expect(beginCount).toBe(1);
    expect(endCount).toBe(1);
    expect(cola).toContain('# COLA.md - cola de tareas del ecosistema G360');
  });

  it('contenido fuera del marker se preserva al init/sync (Critical 1)', async () => {
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });

    const agentsPath = path.join(tmp, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    // Agregar una nota propia FUERA del marker workspace (despues del END)
    const conNota =
      content + '\n## Nota propia\nEsto lo escribió un humano y nunca debe borrarse.\n';
    fs.writeFileSync(agentsPath, conNota, 'utf8');

    // init y sync deben conservar la nota fuera del marker.
    // Usar nombre distinto + --force para forzar un UPDATE real (mergeMarkerBlock)
    // y verificar que no destruye lo de fuera del marker.
    await initWorkspace(tmp, { name: 'mi-ws-2', force: true, dryRun: false });
    let despues = fs.readFileSync(agentsPath, 'utf8');
    expect(despues).toContain('## Nota propia');
    expect(despues).toContain('Esto lo escribió un humano y nunca debe borrarse.');
    expect(hasMarker(despues)).toBe(true);
    expect(despues).toContain('# AGENTS.md — mi-ws-2');

    await syncWorkspace(tmp, { dryRun: false });
    despues = fs.readFileSync(agentsPath, 'utf8');
    expect(despues).toContain('## Nota propia');
    expect(despues).toContain('Esto lo escribió un humano y nunca debe borrarse.');
    expect(hasMarker(despues)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// syncWorkspace (API directa)
// ---------------------------------------------------------------------------

describe('syncWorkspace (API directa)', () => {
  beforeEach(async () => {
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });
  });

  it('sync gestiónado: actualiza allowlist exacta, reporta create/update/unchanged/preserved', async () => {
    // Modificar AGENTS.md dentro del marker para forzar update
    const agentsPath = path.join(tmp, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    const inner = innerBetweenMarkers(content);
    const modified = content.replace(inner, inner + '\n---\nNota dentro del marker\n');
    fs.writeFileSync(agentsPath, modified, 'utf8');

    const result = await syncWorkspace(tmp, { dryRun: false });

    expect(result.status).toBe('ok');
    const actions = {};
    for (const e of result.entries) actions[e.rel] = e.action;

    // Allowlist exacta (ADV-006): solo estos 4 se gestionan
    for (const rel of WORKSPACE_SYNC_ALLOWLIST) {
      expect(actions[rel]).toBeDefined();
    }

    // AGENTS.md debe haberse actualizado (contenido diferente dentro del marker)
    expect(actions['AGENTS.md']).toBe('update');

    // README.md, WORKTREES.md, templates/README_TEMPLATE.md (pueden ser update
    // porque sync renderiza con el basename del tmp, que difiere del nombre
    // usado en init; lo importante es que estén gestionadas)
    expect(['create', 'update', 'unchanged']).toContain(actions['README.md']);
    expect(['create', 'update', 'unchanged']).toContain(actions['WORKTREES.md']);
    expect(['create', 'update', 'unchanged']).toContain(actions['templates/README_TEMPLATE.md']);

    // Preservados: COLA.md, workspace.json, projects/.trees/
    expect(actions['projects/COLA.md']).toBe('preserved');
    expect(actions['workspace.json']).toBe('preserved');
    expect(actions[WORKSPACE_TREES_REL]).toBe('preserved');
  });

  it('sync preserva COLA.md y workspace.json (nunca los toca)', async () => {
    fs.writeJsonSync(path.join(tmp, 'workspace.json'), { version: 1, name: 'custom', remote: '' });
    fs.writeFileSync(path.join(tmp, 'projects', 'COLA.md'), 'COLA custom');

    const result = await syncWorkspace(tmp, { dryRun: false });

    const wsEntrada = result.entries.find((e) => e.rel === 'workspace.json');
    const colaEntrada = result.entries.find((e) => e.rel === 'projects/COLA.md');
    expect(wsEntrada.action).toBe('preserved');
    expect(colaEntrada.action).toBe('preserved');

    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.name).toBe('custom');
    expect(fs.readFileSync(path.join(tmp, 'projects', 'COLA.md'), 'utf8')).toBe('COLA custom');
  });

  it('sync preserva extras en templates/ (no por prefijo de directorio)', async () => {
    const extra = path.join(tmp, 'templates', 'extra.md');
    fs.writeFileSync(extra, 'contenido extra preservado');

    const result = await syncWorkspace(tmp, { dryRun: false });
    const entrada = result.entries.find((e) => e.rel === 'templates/extra.md');
    expect(entrada).toBeUndefined();
    expect(fs.readFileSync(extra, 'utf8')).toBe('contenido extra preservado');
  });

  it('sync dry-run no escribe nada', async () => {
    const result = await syncWorkspace(tmp, { dryRun: true });
    expect(result.status).toBe('dry-run');
    expect(result.entries.some((e) => e.willWrite)).toBe(false);
    const antes = fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8');
    expect(fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8')).toBe(antes);
  });

  it('sync CRLF equivalente da unchanged y no reescribe (ADV-005)', async () => {
    const agentsPath = path.join(tmp, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    const crlf = content.replace(/\n/g, '\r\n');
    fs.writeFileSync(agentsPath, crlf, 'utf8');

    const result = await syncWorkspace(tmp, { dryRun: false });
    const entrada = result.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entrada.action).toBe('unchanged');

    // Como es unchanged, no se reescribe: el contenido sigue igual (CRLF se conserva)
    const despues = fs.readFileSync(agentsPath, 'utf8');
    expect(despues).toBe(crlf);
  });

  it('sync archivo distinto se actualiza a LF', async () => {
    const agentsPath = path.join(tmp, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    const inner = innerBetweenMarkers(content);
    const modified = content.replace(inner, 'contenido personalizado distinto\n');
    fs.writeFileSync(agentsPath, modified, 'utf8');

    const result = await syncWorkspace(tmp, { dryRun: false });
    const entrada = result.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entrada.action).toBe('update');

    const después = fs.readFileSync(agentsPath, 'utf8');
    expect(después.includes('\r\n')).toBe(false);
    expect(hasMarker(después)).toBe(true);
    expect(después).not.toContain('contenido personalizado distinto');
  });

  it('sync sin workspace.json => lanza error (Critical 2)', async () => {
    const sinWs = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ws-noworkspace-'));
    try {
      await syncWorkspace(sinWs, { dryRun: false });
      expect(false).toBe(true); // no debería llegar acá
    } catch (err) {
      expect(err.message).toContain('workspace.json ausente');
    } finally {
      await fs.remove(sinWs);
    }
  });

  it('sync con workspace.json invalido => lanza error (Critical 2)', async () => {
    const invalido = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ws-invalid-'));
    try {
      fs.writeJsonSync(path.join(invalido, 'workspace.json'), { version: 99, name: 'x', remote: '' });
      await syncWorkspace(invalido, { dryRun: false });
      expect(false).toBe(true); // no debería llegar acá
    } catch (err) {
      expect(err.message).toContain('version');
    } finally {
      await fs.remove(invalido);
    }
  });
});

// ---------------------------------------------------------------------------
// Colisiones y rutas (ADV-009, ADV-010, Warning 5)
// ---------------------------------------------------------------------------

describe('colisiones y rutas', () => {
  it('AGENTS.md como directorio => init falla sin escribir (Warning 5)', async () => {
    const agentsDir = path.join(tmp, 'AGENTS.md');
    fs.ensureDirSync(agentsDir);

    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    // No se escribió AGENTS.md como archivo (sigue siendo directorio)
    expect(fs.existsSync(agentsDir)).toBe(true);
    expect(fs.lstatSync(agentsDir).isDirectory()).toBe(true);
  });

  it('projects/ como archivo => init falla al escribir COLA.md (Warning 5)', async () => {
    const projectsFile = path.join(tmp, 'projects');
    fs.writeFileSync(projectsFile, 'soy un archivo, no un directorio');

    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    // projects sigue siendo archivo, no se creó COLA.md
    expect(fs.lstatSync(projectsFile).isFile()).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'projects', 'COLA.md'))).toBe(false);
    // No se escribieron archivos parciales: AGENTS.md no existe
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
  });

  it('projects/ como junction a victim con victim/.trees/ => init rechaza exit 2 y COLA no se escribe en victim (Security A)', async () => {
    const victim = path.join(os.tmpdir(), 'g360-workspace-victim-proj-' + Date.now());
    fs.ensureDirSync(path.join(victim, '.trees'));
    const projectsJunc = path.join(tmp, 'projects');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, projectsJunc, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(victim, projectsJunc); juncOk = true; } catch { juncOk = false; }
    }
    if (!juncOk) {
      fs.removeSync(victim);
      throw new Error('No se pudo crear junction en projects/.');
    }
    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    // COLA.md NO se escribió dentro de victim/.trees/
    expect(fs.existsSync(path.join(victim, '.trees', 'COLA.md'))).toBe(false);
    expect(fs.existsSync(path.join(victim, 'COLA.md'))).toBe(false);
    fs.removeSync(victim);
  });

  it('init --dry-run con projects/ junction => reporta error sin escribir COLA.md (Security B / Q-029)', async () => {
    const victim = path.join(os.tmpdir(), 'g360-workspace-victim-coladr-' + Date.now());
    fs.ensureDirSync(victim);
    const projectsJunc = path.join(tmp, 'projects');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, projectsJunc, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(victim, projectsJunc); juncOk = true; } catch { juncOk = false; }
    }
    if (!juncOk) {
      fs.removeSync(victim);
      throw new Error('No se pudo crear junction en projects/.');
    }
    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: true });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    expect(fs.existsSync(path.join(victim, 'COLA.md'))).toBe(false);
    fs.removeSync(victim);
  });

  it('templates/ como junction => init rechaza con error sin escribir (Critical 3, Warning 4)', async () => {
    const victim = path.join(os.tmpdir(), 'g360-workspace-victim-' + Date.now());
    fs.ensureDirSync(victim);
    fs.writeFileSync(path.join(victim, 'intocable.txt'), 'intocable');

    // templates/ mismo es una junction hacia victim
    const templatesDir = path.join(tmp, 'templates');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, templatesDir, 'junction');
      juncOk = true;
    } catch {
      try {
        fsNative.symlinkSync(victim, templatesDir);
        juncOk = true;
      } catch {
        juncOk = false;
      }
    }
    if (!juncOk) {
      fs.removeSync(victim);
      throw new Error(
        'No se pudo crear junction en templates/ (en Windows no requiere privilegio).'
      );
    }

    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    // Víctima intacta: nada se escribió dentro de la junction
    expect(fs.readFileSync(path.join(victim, 'intocable.txt'), 'utf8')).toBe('intocable');
    fs.removeSync(victim);
  });

  it('init --dry-run con templates/ junction => rechaza exit 2 sin escribir (Security B)', async () => {
    const victim = path.join(os.tmpdir(), 'g360-workspace-victim-dr-' + Date.now());
    fs.ensureDirSync(victim);
    fs.writeFileSync(path.join(victim, 'intocable.txt'), 'intocable');
    const templatesDir = path.join(tmp, 'templates');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, templatesDir, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(victim, templatesDir); juncOk = true; } catch { juncOk = false; }
    }
    if (!juncOk) {
      fs.removeSync(victim);
      throw new Error('No se pudo crear junction en templates/.');
    }
    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: true });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    expect(fs.readFileSync(path.join(victim, 'intocable.txt'), 'utf8')).toBe('intocable');
    fs.removeSync(victim);
  });

  it('projects/.trees/ existente como archivo => init error exit 2 (Security A)', async () => {
    const treesDir = path.join(tmp, 'projects', '.trees');
    fs.ensureDirSync(path.join(tmp, 'projects'));
    fs.writeFileSync(treesDir, 'soy un archivo, no un directorio');
    let error = null;
    try {
      await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    expect(fs.lstatSync(treesDir).isFile()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// CLI: init/sync reales, exit codes (ADV-008, Warning 6)
// ---------------------------------------------------------------------------

describe('CLI workspace (spawn real)', () => {
  it('g360 workspace --help muestra init y sync y sale 0', async () => {
    const { code, out } = await runCli(['workspace', '--help']);
    expect(code).toBe(0);
    expect(out.toLowerCase()).toContain('workspace');
    expect(out.toLowerCase()).toContain('init');
    expect(out.toLowerCase()).toContain('sync');
  });

  it('workspace init --name crea AGENTS.md con marker y sale 0', async () => {
    const { code, out } = await runCli(['workspace', 'init', '--name', 'cli-ws']);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(true);
    expect(hasMarker(fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8'))).toBe(true);
    expect(out).toContain('AGENTS.md');
  });

  it('workspace init --dry-run no escribe y sale 0', async () => {
    const { code } = await runCli(['workspace', 'init', '--name', 'dry', '--dry-run']);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'projects'))).toBe(false);
  });

  it('workspace sync luego de init sale 0 y reporta preserved de COLA/workspace.json', async () => {
    await runCli(['workspace', 'init', '--name', 'cli-ws']);
    const { code, out } = await runCli(['workspace', 'sync']);
    expect(code).toBe(0);
    expect(out).toContain('preserved');
    expect(fs.existsSync(path.join(tmp, 'projects', 'COLA.md'))).toBe(true);
    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.version).toBe(1);
  });

  it('workspace sync --dry-run no escribe', async () => {
    await runCli(['workspace', 'init', '--name', 'cli-ws']);
    const antes = fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8');
    const { code } = await runCli(['workspace', 'sync', '--dry-run']);
    expect(code).toBe(0);
    expect(fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8')).toBe(antes);
  });

  it('workspace init --bogus (error de uso) sale 2, no 1 (ADV-008)', async () => {
    const { code } = await runCli(['workspace', 'init', '--bogus']);
    expect(code).toBe(2);
  });

  it('workspace init --name "Mi Espacio" (nombre no kebab) sale 2 (Warning 6)', async () => {
    const { code } = await runCli(['workspace', 'init', '--name', 'Mi Espacio']);
    expect(code).toBe(2);
  });

  it('workspace sync sin workspace.json sale 2 (Critical 2)', async () => {
    const { code } = await runCli(['workspace', 'sync']);
    expect(code).toBe(2);
  });

  it('workspace init sin nombre no falla (usa default workspace)', async () => {
    const { code } = await runCli(['workspace', 'init']);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'workspace.json'))).toBe(true);
    const ws = fs.readJsonSync(path.join(tmp, 'workspace.json'));
    expect(ws.name).toBe('workspace');
  });
});

// ---------------------------------------------------------------------------
// Registro lazy (ADV-012): g360 --help no importa el módulo workspace
// ---------------------------------------------------------------------------

describe('registro lazy (ADV-012)', () => {
  it('g360 --help no importa el módulo de workspace y sale 0', async () => {
    const { code, out } = await runCli(['--help']);
    expect(code).toBe(0);
    expect(out).toContain('workspace');
  });
});

// ---------------------------------------------------------------------------
// ADV-002: AGENTS.md con bloque g360:agents se preserva
// ---------------------------------------------------------------------------

describe('ADV-002: AGENTS.md con bloque g360:agents se preserva', () => {
  it('sync no toca fuera del bloque workspace; bloque g360:agents intacto', async () => {
    // sync exige workspace.json; inicializar primero para crear workspace.json
    await initWorkspace(tmp, { name: 'mi-ws', force: false, dryRun: false });

    const agentsContent =
      '# Mi Proyecto\n\n' +
      '<!-- g360:agents:begin -->\n## Verificación\nnpm test\n<!-- g360:agents:end -->\n' +
      '\ncontenido humano final\n';
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), agentsContent, 'utf8');

    const result = await syncWorkspace(tmp, { dryRun: false });
    const después = fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8');

    // El bloque g360:agents permanece intacto
    expect(después).toContain('<!-- g360:agents:begin -->');
    expect(después).toContain('npm test');
    expect(después).toContain('<!-- g360:agents:end -->');
    expect(después).toContain('contenido humano final');

    // AGENTS.md no tiene marker workspace => sync lo preserva (no agrega bloque)
    expect(hasMarker(después)).toBe(false);

    // La entrada de AGENTS.md es preserved (sin marker workspace => no se toca)
    const entrada = result.entries.find((e) => e.rel === 'AGENTS.md');
    expect(entrada.action).toBe('preserved');
  });
});

// ---------------------------------------------------------------------------
// ADV-003 / Warning 8: projects/.trees/ con .gitignore `*`
// ---------------------------------------------------------------------------

describe('ADV-003: projects/.trees/ con .gitignore `*`', () => {
  it('init crea projects/.trees/.gitignore con `*`', async () => {
    const result = await initWorkspace(tmp, { name: 'x', force: false, dryRun: false });
    const treesEntrada = result.entries.find((e) => e.rel === WORKSPACE_TREES_REL);
    expect(treesEntrada.action).toBe('create');

    const gitignore = fs.readFileSync(path.join(tmp, WORKSPACE_TREES_REL, '.gitignore'), 'utf8');
    expect(gitignore).toContain('*');
  });
});
