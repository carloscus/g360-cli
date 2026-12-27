/**
 * @file src/commands/models.test.js
 * @description Tests de CLI para `g360 models`. Spawn real contra src/cli.js
 * con --state-file temporal (mkdtemp). Nunca toca ~/.g360 real.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { expandirStatePath } from './models.js';

const CLI = path.resolve(__dirname, '../../src/cli.js');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-models-cli-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

function sf(nombre = 'breaker.json') {
  return path.join(tmp, nombre);
}

// ---------------------------------------------------------------------------
// expandirStatePath — puro, sin tocar disco (ni ~/.g360 real)
// ---------------------------------------------------------------------------

describe('models CLI — expandirStatePath (~)', () => {
  it('expande ~ a os.homedir()', () => {
    expect(expandirStatePath('~/x/state.json')).toBe(path.join(os.homedir(), 'x', 'state.json'));
  });

  it('~ solo devuelve os.homedir()', () => {
    expect(expandirStatePath('~')).toBe(os.homedir());
  });

  it('ruta relativa sin ~ se resuelve contra cwd', () => {
    expect(expandirStatePath('rel/estado.json')).toBe(path.resolve(process.cwd(), 'rel/estado.json'));
  });

  it('ruta absoluta pasa sin cambios', () => {
    const abs = path.join(os.tmpdir(), 'a', 'b.json');
    expect(expandirStatePath(abs)).toBe(abs);
  });

  it('~ con separadores mixtos y directorios anidados', () => {
    expect(expandirStatePath('~/a/b/c.json')).toBe(path.join(os.homedir(), 'a', 'b', 'c.json'));
  });

  it('sin argumento devuelve DEFAULT_STATE_FILE', () => {
    expect(expandirStatePath(undefined)).toContain('.g360');
    expect(expandirStatePath(undefined)).toContain('state');
    expect(expandirStatePath(undefined)).toContain('model-breaker.json');
  });
});

// ---------------------------------------------------------------------------
// Ejecuta `node src/cli.js models ...` con cwd=tmp. Devuelve {code, stdout, stderr}.
function runCli(args, cwd = tmp) {
  try {
    const out = execFileSync('node', [CLI, 'models', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (err) {
    return {
      code: err.status == null ? 1 : err.status,
      stdout: err.stdout != null ? err.stdout.toString('utf8') : '',
      stderr: err.stderr != null ? err.stderr.toString('utf8') : '',
    };
  }
}

function parseJson(stdout) {
  return JSON.parse(stdout);
}

describe('models CLI — help y uso (F-01 / F-05)', () => {
  it('g360 --help registra el comando models', () => {
    const res = runCli(['--help'], tmp);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('models');
  });

  it('--role ausente => exit 2, mensaje a stderr, sin JSON', () => {
    const res = runCli(['--json']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('--role');
  });

  it('opcion desconocida => exit 2, sin JSON', () => {
    const res = runCli(['--role', 'architect', '--opcion-rara', '--json']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('opcion-rara');
  });

  it('--record-failure y --reset juntos => exit 2 JSON USAGE', () => {
    const res = runCli([
      '--role', 'architect',
      '--record-failure', PRIMARIO(),
      '--reset', '--json', '--state-file', sf(),
    ]);
    expect(res.code).toBe(2);
    const doc = parseJson(res.stdout);
    expect(doc.error.code).toBe('USAGE');
  });

  it('rol inexistente => exit 2 JSON error INVALID_ROLE (W5)', () => {
    const res = runCli(['--role', 'rol-inexistente', '--json', '--state-file', sf()]);
    expect(res.code).toBe(2);
    const doc = parseJson(res.stdout);
    expect(doc.role).toBe('rol-inexistente');
    expect(doc.model).toBe(null);
    expect(doc.family).toBe(null);
    expect(doc.position).toBe(null);
    expect(doc.exhausted).toBe(false);
    expect(doc.error.code).toBe('INVALID_ROLE');
    expect(doc.error.message).toContain("rol-inexistente");
  });
});

describe('models CLI — resolucion exitosa (exit 0)', () => {
  it('rol valido sin estado => primario posicion 0', () => {
    const res = runCli(['--role', 'architect', '--json', '--state-file', sf()]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.role).toBe('architect');
    expect(doc.model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    expect(doc.family).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(doc.position).toBe(0);
    expect(doc.exhausted).toBe(false);
    expect(doc.reason).toBe(null);
    expect(doc.excludedFamilies).toEqual([]);
  });

  it('modo texto imprime una linea rol/modelo/familia/posicion', () => {
    const res = runCli(['--role', 'architect', '--state-file', sf()]);
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe(
      'architect nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none nemotron-3.5-super-vl-120b-a12b 0'
    );
  });

  it('resolucion repetida => mismo resultado (determinista)', () => {
    const file = sf();
    const a = runCli(['--role', 'architect', '--json', '--state-file', file]);
    const b = runCli(['--role', 'architect', '--json', '--state-file', file]);
    expect(a.stdout).toBe(b.stdout);
    expect(parseJson(a.stdout).position).toBe(0);
  });
});

describe('models CLI — record-failure (persistencia)', () => {
  it('persiste modelo + familia + reason y resuelve el siguiente', () => {
    const file = sf();
    const primario = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
    const r1 = runCli(['--role', 'architect', '--record-failure', primario, '--reason', 'quota', '--json', '--state-file', file]);
    expect(r1.code).toBe(0);
    const d1 = parseJson(r1.stdout);
    expect(d1.model).toBe('opencode-go/deepseek-v4.1-flash#high');
    expect(d1.position).toBe(1);

    const estado = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(estado.roles.architect.failedModels).toEqual([primario]);
    expect(estado.roles.architect.failedFamilies).toEqual(['nemotron-3.5-super-vl-120b-a12b']);
    expect(estado.roles.architect.reasons).toEqual({ [primario]: 'quota' });
  });

  it('sin reason => reasons[modelo] null', () => {
    const file = sf();
    const primario = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
    runCli(['--role', 'architect', '--record-failure', primario, '--json', '--state-file', file]);
    const estado = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(estado.roles.architect.reasons).toEqual({ [primario]: null });
  });

  it('preserva otros roles', () => {
    const file = sf();
    // Pre-cargar estado de reviewer
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      roles: {
        reviewer: { failedModels: ['opencode-go/glm-5.3#max'], failedFamilies: ['glm-5.3'], reasons: { 'opencode-go/glm-5.3#max': 'credencial' } },
      },
    }), 'utf8');
    const primario = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
    runCli(['--role', 'architect', '--record-failure', primario, '--json', '--state-file', file]);
    const estado = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(estado.roles.reviewer.failedModels).toEqual(['opencode-go/glm-5.3#max']);
    expect(estado.roles.architect.failedModels).toEqual([primario]);
  });

  it('modelo no perteneciente a la fila => exit 2 INVALID_MODEL', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--record-failure', 'modelo-inexistente#x', '--json', '--state-file', file]);
    expect(res.code).toBe(2);
    const doc = parseJson(res.stdout);
    expect(doc.error.code).toBe('INVALID_MODEL');
  });
});

describe('models CLI — reset', () => {
  it('elimina solo el estado del rol y vuelve al primario', () => {
    const file = sf();
    const primario = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
    runCli(['--role', 'architect', '--record-failure', primario, '--json', '--state-file', file]);
    const rst = runCli(['--role', 'architect', '--reset', '--json', '--state-file', file]);
    expect(rst.code).toBe(0);
    const doc = parseJson(rst.stdout);
    expect(doc.model).toBe(primario);
    expect(doc.position).toBe(0);
    const estado = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(estado.roles.architect).toBeUndefined();
  });

  it('archivo inexistente => no crea archivo', () => {
    const file = sf('nada.json');
    expect(fs.existsSync(file)).toBe(false);
    const res = runCli(['--role', 'architect', '--reset', '--json', '--state-file', file]);
    expect(res.code).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('models CLI — fila agotada (exit 3)', () => {
  it('modo puro agotado => null/exhausted/exit 3 sin escribir', () => {
    const file = sf();
    const modelos = [
      'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
      'opencode-go/deepseek-v4.1-flash#high',
      'opencode-go/minimax-m3.1-flash#high',
      'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b#high',
      'openrouter/anthropic/claude-sonnet-5.6#high',
    ];
    for (const m of modelos) {
      runCli(['--role', 'architect', '--record-failure', m, '--json', '--state-file', file]);
    }
    const antes = fs.readFileSync(file);
    const res = runCli(['--role', 'architect', '--json', '--state-file', file]); // modo puro
    expect(res.code).toBe(3);
    const doc = parseJson(res.stdout);
    expect(doc.exhausted).toBe(true);
    expect(doc.model).toBe(null);
    expect(doc.family).toBe(null);
    expect(doc.position).toBe(null);
    expect(fs.readFileSync(file)).toEqual(antes); // sin escritura
  });
});

describe('models CLI — exclude-family (F-08)', () => {
  it('excluye familia comparando lowercase sin persistir', () => {
    const file = sf();
    const res = runCli([
      '--role', 'architect', '--exclude-family', 'nemotron-3.5-super-vl-120b-a12b',
      '--json', '--state-file', file,
    ]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.model).toBe('opencode-go/deepseek-v4.1-flash#high');
    expect(doc.excludedFamilies).toEqual(['nemotron-3.5-super-vl-120b-a12b']);
    // No persiste
    expect(fs.existsSync(file)).toBe(false);
  });

  it('exclude-family repetible normaliza unica ordenada', () => {
    const file = sf();
    const res = runCli([
      '--role', 'architect',
      '--exclude-family', 'Nemotron-3.5-Super-Vl-120b-A12b',
      '--exclude-family', 'nemotron-3.5-super-vl-120b-a12b',
      '--json', '--state-file', file,
    ]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.excludedFamilies).toEqual(['nemotron-3.5-super-vl-120b-a12b']);
  });

  it('familia inexistente no altera la resolucion', () => {
    const file = sf();
    const res = runCli([
      '--role', 'architect', '--exclude-family', 'familia-que-no-existe',
      '--json', '--state-file', file,
    ]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout).model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });
});

describe('models CLI — reason (isModelValid)', () => {
  it('quota salta modelos #none', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--reason', 'quota', '--json', '--state-file', file]);
    expect(res.code).toBe(0);
    // architect[0] es #none, con quota se salta -> siguiente con proveedor
    expect(parseJson(res.stdout).model).toBe('opencode-go/deepseek-v4.1-flash#high');
  });

  it('expirado salta modelos con proveedor', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--reason', 'expirado', '--json', '--state-file', file]);
    expect(parseJson(res.stdout).model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('credencial salta modelos con proveedor', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--reason', 'credencial', '--json', '--state-file', file]);
    expect(parseJson(res.stdout).model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('razon neutra no filtra', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--reason', 'timeout', '--json', '--state-file', file]);
    expect(parseJson(res.stdout).model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });
});

describe('models CLI — estado corrupto / I-O', () => {
  it('state corrupto => exit 1 sin sobrescribir', () => {
    const file = sf();
    fs.writeFileSync(file, '{ no es json valido', 'utf8');
    const antes = fs.readFileSync(file, 'utf8');
    const res = runCli(['--role', 'architect', '--json', '--state-file', file]);
    expect(res.code).toBe(1);
    const doc = parseJson(res.stdout);
    expect(doc.error.code).toBe('STATE_INVALID');
    expect(fs.readFileSync(file, 'utf8')).toBe(antes);
  });

  it('state-file apuntando a un directorio => exit 1 STATE_IO (F-03)', () => {
    const dir = path.join(tmp, 'un-directorio');
    fs.mkdirSync(dir);
    const res = runCli(['--role', 'architect', '--json', '--state-file', dir]);
    expect(res.code).toBe(1);
    const doc = parseJson(res.stdout);
    expect(doc.error.code).toBe('STATE_IO');
  });
});

describe('models CLI — JSON determinista y sin banners', () => {
  it('stdout es un unico documento JSON sin banners', () => {
    const file = sf();
    const res = runCli(['--role', 'architect', '--json', '--state-file', file]);
    expect(res.code).toBe(0);
    expect(res.stdout.trim().startsWith('{')).toBe(true);
    expect(res.stdout.trim().endsWith('}')).toBe(true);
    // Solo un documento
    expect(JSON.parse(res.stdout)).toBeDefined();
  });
});

// Helper local para evitar referencia a funcion no definida arriba
function PRIMARIO() {
  return 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
}
