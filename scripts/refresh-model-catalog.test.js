import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/refresh-model-catalog.js');

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-catalog-test-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

function runScript(args, cwd = tmpDir) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

describe('scripts/refresh-model-catalog', () => {
  it('--help sale con exit 0', () => {
    const r = runScript(['--help']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Uso:');
  });

  it('escribe snapshot con forma exacta, indent 2 y newline final', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'kilo/zzz\nkilo/aaa\nagnes/c\nagnes/a\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');

    const contenido = fs.readFileSync(output, 'utf8');
    expect(contenido.endsWith('\n')).toBe(true);
    const snapshot = JSON.parse(contenido);
    expect(snapshot).toEqual({
      version: 1,
      source: { command: 'opencode models', refresh: 'npm run models:refresh' },
      providers: {
        agnes: ['agnes/a', 'agnes/c'],
        kilo: ['kilo/aaa', 'kilo/zzz'],
      },
    });
    // Indent 2: cada nivel usa 2 espacios.
    expect(contenido).toContain('  "providers": {');
    expect(contenido).toContain('    "agnes": [');
  });

  it('re-ejecución byte-idéntica', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'nvidia/a\nnvidia/b\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');

    const r1 = runScript(['--input', input, '--output', output]);
    expect(r1.status).toBe(0);
    const primera = fs.readFileSync(output, 'utf8');

    const r2 = runScript(['--input', input, '--output', output]);
    expect(r2.status).toBe(0);
    const segunda = fs.readFileSync(output, 'utf8');

    expect(segunda).toBe(primera);
  });

  it('ids desordenados y CRLF => agrupa y ordena', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'openrouter/b\r\nopenrouter/a\r\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).toBe(0);
    const snapshot = JSON.parse(fs.readFileSync(output, 'utf8'));
    expect(snapshot.providers.openrouter).toEqual(['openrouter/a', 'openrouter/b']);
  });

  it('linea sin / => exit != 0 y no sobrescribe output existente', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'idsinbarra\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');
    fs.writeFileSync(output, 'SENTINEL', 'utf8');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toBe('SENTINEL');
  });

  it('id con # => exit != 0 y no sobrescribe output existente', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'opencode/modelo#x\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');
    fs.writeFileSync(output, 'SENTINEL', 'utf8');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toBe('SENTINEL');
  });

  it('id con whitespace interno => exit != 0 y no sobrescribe output existente', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'opencode/modelo con espacio\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');
    fs.writeFileSync(output, 'SENTINEL', 'utf8');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toBe('SENTINEL');
  });

  it('archivo vacío => exit != 0 y no sobrescribe output existente', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, '', 'utf8');
    const output = path.join(tmpDir, 'out.json');
    fs.writeFileSync(output, 'SENTINEL', 'utf8');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toBe('SENTINEL');
  });

  it('duplicados => exit != 0 y no sobrescribe output existente', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'agnes/a\nagnes/a\n', 'utf8');
    const output = path.join(tmpDir, 'out.json');
    fs.writeFileSync(output, 'SENTINEL', 'utf8');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toBe('SENTINEL');
  });

  it('--input inexistente => exit != 0 con error claro', () => {
    const output = path.join(tmpDir, 'out.json');
    const r = runScript(['--input', path.join(tmpDir, 'no-existe.txt'), '--output', output]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('No se encontró el archivo de entrada');
  });

  it('--output a ruta nueva escribe el archivo', () => {
    const input = path.join(tmpDir, 'modelos.txt');
    fs.writeFileSync(input, 'kilo/a\n', 'utf8');
    const output = path.join(tmpDir, 'sub', 'nuevo.json');

    const r = runScript(['--input', input, '--output', output]);
    expect(r.status).toBe(0);
    expect(fs.existsSync(output)).toBe(true);
    const snapshot = JSON.parse(fs.readFileSync(output, 'utf8'));
    expect(snapshot.providers.kilo).toEqual(['kilo/a']);
  });
});
