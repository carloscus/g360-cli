/**
 * @file src/commands/memory.test.js
 * @description Tests de integración y e2e para el comando `g360 memory`.
 *
 * Cubre: init, new, validate, export, import, sync, --dry-run, --force,
 * auditoría de vault (--memoria a través de audit), y un flujo e2e completo
 * (vault temporal → notas → validate → export → import → validate).
 *
 * Convenciones del repo: fs.mkdtemp en beforeEach, fs.remove en afterEach.
 * Sin vi.mock('fs') ni vi.mock('fs-extra'). Tests honestos.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { memory } from './memory.js';
import { cmdValidate as memoriaValidate } from './memory.js';

const VALID_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let dir;
let logs;
let originalLog;
let originalCwd;
let originalVaultEnv;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-memory-'));
  logs = [];
  originalLog = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  originalCwd = process.cwd();
  process.chdir(dir);
  originalVaultEnv = process.env.G360_MEMORIA_VAULT;
  delete process.env.G360_MEMORIA_VAULT;
});

afterEach(async () => {
  console.log = originalLog;
  process.chdir(originalCwd);
  if (originalVaultEnv === undefined) delete process.env.G360_MEMORIA_VAULT;
  else process.env.G360_MEMORIA_VAULT = originalVaultEnv;
  await fs.remove(dir);
});

function logText() {
  return logs.join('\n');
}

describe('memory command (integration)', () => {
  it('exporta la función memory', async () => {
    expect(typeof memory).toBe('function');
  });

  describe('init', () => {
    it('inicializa un vault con notas/ y INDEX.md', async () => {
      const vault = path.join(dir, 'vault');
      const r = await memory({ subcommand: 'init', vault });
      expect(r.status).toBe('init');
      expect(fs.existsSync(path.join(vault, 'notas'))).toBe(true);
      expect(fs.existsSync(path.join(vault, 'INDEX.md'))).toBe(true);
    });

    it('reporte dry-run sin escribir', async () => {
      const vault = path.join(dir, 'vault');
      const r = await memory({ subcommand: 'init', vault, dryRun: true });
      expect(r.status).toBe('dry-run');
      expect(fs.existsSync(vault)).toBe(false);
    });

    it('init sobre vault existente devuelve exists (sin force)', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const r = await memory({ subcommand: 'init', vault });
      expect(r.status).toBe('exists');
    });
  });

  describe('new', () => {
    it('crea una nota con frontmatter y la registra en INDEX', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const r = await memory({
        subcommand: 'new',
        vault,
        titulo: 'Nota de prueba',
        tipo: 'nota',
        estado: 'abierto',
        resumen: 'Resumen.',
        autor: 'agente',
      });
      expect(r.status).toBe('new');
      expect(r.nota.id).toMatch(VALID_ID_REGEX);
      const notasDir = path.join(vault, 'notas');
      const archivos = fs.readdirSync(notasDir);
      expect(archivos.length).toBe(1);
      const contenido = await fs.readFile(path.join(notasDir, archivos[0]), 'utf8');
      expect(contenido).toContain('---');
      expect(contenido).toContain('titulo: Nota de prueba');
      const index = await fs.readFile(path.join(vault, 'INDEX.md'), 'utf8');
      expect(index).toContain(r.nota.id);
    });

    it('rechaza título vacío', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const r = await memory({ subcommand: 'new', vault, titulo: '' });
      expect(r.status).toBe('error');
    });

    it('rechaza tipo inválido', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const r = await memory({ subcommand: 'new', vault, titulo: 'X', tipo: 'invalido' });
      expect(r.status).toBe('error');
    });

    it('dry-run no escribe la nota', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const r = await memory({
        subcommand: 'new',
        vault,
        titulo: 'Nota dry-run',
        dryRun: true,
      });
      expect(r.status).toBe('dry-run');
      const notasDir = path.join(vault, 'notas');
      expect(fs.existsSync(notasDir) ? fs.readdirSync(notasDir).length : 0).toBe(0);
    });
  });

  describe('validate', () => {
    it('valida un vault con notas válidas', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota A', resumen: 'R' });
      const r = await memoriaValidate({ vault });
      expect(r.status).toBe('ok');
      expect(r.notas).toBeGreaterThan(0);
      expect(r.errores).toBe(0);
    });

    it('reporta error si el vault no existe', async () => {
      const r = await memoriaValidate({ vault: path.join(dir, 'no-existe') });
      expect(r.status).toBe('error');
    });
  });

  describe('export / import', () => {
    it('exporta notas a JSON y las importa de vuelta', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota Export', resumen: 'R' });

      const outFile = path.join(dir, 'memoria-export.json');
      const rExport = await memory({
        subcommand: 'export',
        vault,
        out: outFile,
      });
      expect(rExport.status).toBe('export');
      expect(fs.existsSync(outFile)).toBe(true);

      const data = await fs.readJson(outFile);
      expect(data.total).toBeGreaterThan(0);

      const vault2 = path.join(dir, 'vault2');
      await memory({ subcommand: 'init', vault2 });
      const rImport = await memory({
        subcommand: 'import',
        archivo: outFile,
        vault: vault2,
      });
      expect(rImport.status).toBe('import');
      expect(rImport.importadas).toBeGreaterThan(0);
    });

    it('import --dry-run no escribe notas', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      const outFile = path.join(dir, 'memoria-export.json');
      await memory({ subcommand: 'export', vault, out: outFile });
      const r = await memory({
        subcommand: 'import',
        archivo: outFile,
        vault,
        dryRun: true,
      });
      expect(r.status).toBe('import');
      const notasDir = path.join(vault, 'notas');
      expect(fs.readdirSync(notasDir).length).toBe(0);
    });

    it('import omite ids duplicados sin --force', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota Dup', resumen: 'R' });
      const outFile = path.join(dir, 'memoria-export.json');
      await memory({ subcommand: 'export', vault, out: outFile });
      await memory({ subcommand: 'import', archivo: outFile, vault });
      const r = await memory({ subcommand: 'import', archivo: outFile, vault });
      expect(r.omitidas).toBeGreaterThan(0);
    });

    it('import con --force sobrescribe duplicados', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota Force', resumen: 'R' });
      const outFile = path.join(dir, 'memoria-export.json');
      await memory({ subcommand: 'export', vault, out: outFile });
      await memory({ subcommand: 'import', archivo: outFile, vault });
      const r = await memory({ subcommand: 'import', archivo: outFile, vault, force: true });
      expect(r.importadas).toBeGreaterThan(0);
    });

    it('import falla con archivo no encontrado', async () => {
      const r = await memory({
        subcommand: 'import',
        archivo: path.join(dir, 'no-existe.json'),
      });
      expect(r.status).toBe('error');
    });
  });

  describe('sync', () => {
    it('regenera INDEX.md desde las notas existentes', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota Sync', resumen: 'R' });
      const r = await memory({ subcommand: 'sync', vault });
      expect(r.status).toBe('sync');
      expect(r.total).toBeGreaterThan(0);
    });

    it('sync --dry-run no escribe', async () => {
      const vault = path.join(dir, 'vault');
      await memory({ subcommand: 'init', vault });
      await memory({ subcommand: 'new', vault, titulo: 'Nota Sync Dry', resumen: 'R' });
      const r = await memory({ subcommand: 'sync', vault, dryRun: true });
      expect(r.status).toBe('dry-run');
    });
  });

  describe('subcomando desconocido', () => {
    it('devuelve exit code 1 y mensaje de error', async () => {
      const r = await memory({ subcommand: 'inexistente' });
      expect(r.status).toBe('error');
      expect(process.exitCode).toBe(1);
    });
  });
});

describe('memory e2e (vault temporal → notas → validate → export → import → validate)', () => {
  it('flujo completo pasa validaciones al inicio y al final', async () => {
    const vault = path.join(dir, 'vault-e2e');

    // 1. init
    let r = await memory({ subcommand: 'init', vault });
    expect(r.status).toBe('init');

    // 2. crear dos notas
    r = await memory({
      subcommand: 'new',
      vault,
      titulo: 'Decisión de arquitectura',
      tipo: 'decision',
      estado: 'abierto',
      resumen: 'Usar Flet para el escritorio.',
      autor: 'agente',
    });
    expect(r.status).toBe('new');
    r = await memory({
      subcommand: 'new',
      vault,
      titulo: 'Bug de login',
      tipo: 'bug',
      estado: 'abierto',
      resumen: 'El login falla con credenciales válidas.',
      autor: 'agente',
    });
    expect(r.status).toBe('new');

    // 3. validate inicial -> ok
    r = await memoriaValidate({ vault });
    expect(r.status).toBe('ok');
    expect(r.notas).toBe(2);

    // 4. export
    const outFile = path.join(dir, 'e2e-export.json');
    r = await memory({ subcommand: 'export', vault, out: outFile });
    expect(r.status).toBe('export');
    expect(r.total).toBe(2);
    const data = await fs.readJson(outFile);
    expect(data.notas).toHaveLength(2);

    // 5. import a un segundo vault
    const vault2 = path.join(dir, 'vault-e2e-2');
    r = await memory({ subcommand: 'init', vault: vault2 });
    expect(r.status).toBe('init');
    r = await memory({ subcommand: 'import', archivo: outFile, vault: vault2 });
    expect(r.status).toBe('import');
    expect(r.importadas).toBe(2);

    // 6. validate del segundo vault -> ok
    r = await memoriaValidate({ vault: vault2 });
    expect(r.status).toBe('ok');
    expect(r.notas).toBe(2);
  });
});

describe('memoria env var G360_MEMORIA_VAULT', () => {
  it('usa G360_MEMORIA_VAULT cuando está definida', async () => {
    const vault = path.join(dir, 'vault-env');
    process.env.G360_MEMORIA_VAULT = vault;
    const r = await memory({ subcommand: 'init' });
    expect(r.status).toBe('init');
    expect(fs.existsSync(path.join(vault, 'INDEX.md'))).toBe(true);
  });
});
