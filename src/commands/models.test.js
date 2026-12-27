/**
 * @file src/commands/models.test.js
 * @description Tests de CLI para `g360 models`. Spawn real contra src/cli.js
 * con --state-file temporal (mkdtemp). Nunca toca ~/.g360 real.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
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
  const res = spawnSync('node', [CLI, 'models', ...args], {
    cwd,
    encoding: 'utf8',
  });
  return {
    code: res.status == null ? 1 : res.status,
    stdout: res.stdout != null ? res.stdout.toString('utf8') : '',
    stderr: res.stderr != null ? res.stderr.toString('utf8') : '',
  };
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

// ---------------------------------------------------------------------------
// record-outcome (Q-036c) + F-04/F-05/F-06
// ---------------------------------------------------------------------------

describe('models CLI — record-outcome (Q-036c)', () => {
  const PRIMARIO_ARCH = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';

  function outFile(nombre = 'outcomes.jsonl') {
    return path.join(tmp, nombre);
  }
  function breakerFile() {
    return path.join(tmp, 'breaker.json');
  }

  it('registra outcome ok y devuelve doc Q-036b con reason null (exit 0, 1 linea)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect',
      '--record-outcome', 'ok',
      '--latency-ms', '1200',
      '--state-file', breakerFile(),
      '--outcomes-file', file,
      '--json',
    ]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.role).toBe('architect');
    expect(doc.model).toBe(PRIMARIO_ARCH);
    expect(doc.reason).toBe(null);
    expect(doc.exhausted).toBe(false);
    const lineas = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lineas.length).toBe(1);
    const obj = JSON.parse(lineas[0]);
    expect(obj.role).toBe('architect');
    expect(obj.model).toBe(PRIMARIO_ARCH);
    expect(obj.outcome).toBe('ok');
    expect(obj.latencyMs).toBe(1200);
    expect(obj.reason).toBe(null);
    expect(obj.ts).toBeDefined();
  });

  it('reason trimeado en doc y en la linea', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect',
      '--record-outcome', 'timeout',
      '--latency-ms', '500',
      '--reason', '  quota agotada  ',
      '--state-file', breakerFile(),
      '--outcomes-file', file,
      '--json',
    ]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.reason).toBe('quota agotada');
    const linea = JSON.parse(fs.readFileSync(file, 'utf8').trim());
    expect(linea.reason).toBe('quota agotada');
    expect(linea.outcome).toBe('timeout');
    expect(linea.latencyMs).toBe(500);
  });

  it('reason ausente => null en doc y linea', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'error', '--latency-ms', '700',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout).reason).toBe(null);
    expect(JSON.parse(fs.readFileSync(file, 'utf8').trim()).reason).toBe(null);
  });

  it('reason vacio => USAGE exit 2 (F-06)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100',
      '--reason', '   ',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('USAGE');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('reason >1000 chars => USAGE exit 2 (F-06)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100',
      '--reason', 'x'.repeat(1001),
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('USAGE');
  });

  it('--latency-ms requerido con --record-outcome', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('USAGE');
  });

  it('--latency-ms negativo/noentero => USAGE exit 2', () => {
    const file = outFile();
    const r1 = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '-5',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(r1.code).toBe(2);
    const r2 = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '3.5',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(r2.code).toBe(2);
  });

  it('record-outcome NO filtra candidatos por reason (resuelve primario aunque quota)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect',
      '--record-outcome', 'ok',
      '--latency-ms', '100',
      '--reason', 'quota',
      '--state-file', breakerFile(),
      '--outcomes-file', file,
      '--json',
    ]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout).model).toBe(PRIMARIO_ARCH); // #none, no se salta
  });

  it('si resolucion agota, NO escribe outcome y conserva exit 3', () => {
    const file = outFile();
    const sf = breakerFile();
    // Agotar la fila de architect
    const modelos = [
      'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
      'opencode-go/deepseek-v4.1-flash#high',
      'opencode-go/minimax-m3.1-flash#high',
      'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b#high',
      'openrouter/anthropic/claude-sonnet-5.6#high',
    ];
    for (const m of modelos) {
      runCli(['--role', 'architect', '--record-failure', m, '--json', '--state-file', sf]);
    }
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100',
      '--outcomes-file', file, '--state-file', sf, '--json',
    ]);
    expect(res.code).toBe(3);
    expect(fs.existsSync(file)).toBe(false); // no escribio outcome
  });

  it('best-effort warning no cambia el exit cuando falla el append', () => {
    const file = path.join(tmp, 'no-such-dir', 'sub', 'outcomes.jsonl');
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    // mkdir recursivo lo crea, por tanto sale exit 0 y escribe
    expect(res.code).toBe(0);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('--record-outcome bogus (fuera de enum) => USAGE exit 2 (C1)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'bogus', '--latency-ms', '100',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('USAGE');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('--record-outcome OK mayuscula => USAGE exit 2 (case-sensitive, C1)', () => {
    const file = outFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'OK', '--latency-ms', '100',
      '--state-file', breakerFile(),
      '--outcomes-file', file, '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('USAGE');
  });

  it('models record-outcome (posicional sin opcion) => accion desconocida F-09, stderr exit 2 sin JSON', () => {
    const res = runCli(['record-outcome', '--role', 'architect', '--latency-ms', '100', '--json']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('record-outcome');
  });

  it('--outcomes-file apuntando a un directorio existente => warning stderr, exit 0, recorded:false (F-05/W2)', () => {
    const dir = path.join(tmp, 'un-directorio');
    fs.mkdirSync(dir);
    const breaker = breakerFile();
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100',
      '--state-file', breaker,
      '--outcomes-file', dir, // directorio existente -> EISDIR al append
      '--json',
    ]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.outcome.recorded).toBe(false);
    expect(doc.outcome.warning).toBeTruthy();
    expect(res.stderr).toContain('warning: no se pudo registrar el outcome');
  });
});

// ---------------------------------------------------------------------------
// report (Q-036c) + F-01/F-07/F-08
// ---------------------------------------------------------------------------

describe('models CLI — report (Q-036c)', () => {
  function outFile(nombre = 'outcomes.jsonl') {
    return path.join(tmp, nombre);
  }

  function escribirLineas(file, lineas) {
    fs.writeFileSync(file, lineas.map((l) => (typeof l === 'string' ? l : JSON.stringify(l)) + '\n').join(''), 'utf8');
  }

  const lineaOk = (rol, modelo, ms = 100) => ({
    ts: '2026-12-26T10:00:00.000Z', role: rol, model: modelo, outcome: 'ok', latencyMs: ms, reason: null,
  });
  const lineaErr = (rol, modelo, ms = 200) => ({
    ts: '2026-12-26T10:00:00.000Z', role: rol, model: modelo, outcome: 'error', latencyMs: ms, reason: null,
  });

  it('log vacio => {"minSamples":3,"roles":[]} exit 0 sin crear archivo', () => {
    const file = outFile('vacio.jsonl');
    expect(fs.existsSync(file)).toBe(false);
    const res = runCli(['report', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc).toEqual({ minSamples: 3, roles: [] });
    expect(fs.existsSync(file)).toBe(false); // report no escribe
  });

  it('log ilegible (EACCES/ENOTDIR) => roles:[] exit 0 (F-01)', () => {
    const dir = path.join(tmp, 'un-directorio');
    fs.mkdirSync(dir);
    const res = runCli(['report', '--json', '--outcomes-file', dir]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout)).toEqual({ minSamples: 3, roles: [] });
  });

  it('log corrupto / 0 lineas validas => roles:[] exit 0 (F-01)', () => {
    const file = outFile('corrupto.jsonl');
    fs.writeFileSync(file, 'basura\n{ no es json\n\n', 'utf8');
    const res = runCli(['report', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout)).toEqual({ minSamples: 3, roles: [] });
  });

  it('log mixto (validas + basura) => agrega solo las validas (F-01)', () => {
    const file = outFile('mixto.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 100),
      'linea de basura totalmente invalida',
      { ts: 'no-fecha', role: 'x', model: 'y', outcome: 'ok', latencyMs: 1 },
      lineaOk('architect', 'm-a', 200),
      lineaErr('architect', 'm-b', 50),
    ]);
    const res = runCli(['report', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.roles.length).toBe(1);
    const ma = doc.roles[0].models.find((m) => m.model === 'm-a');
    expect(ma.attempts).toBe(2);
    expect(ma.ok).toBe(2);
    expect(ma.fail).toBe(0);
  });

  it('texto sin datos => "Sin outcomes para reportar."', () => {
    const file = outFile('vacio2.jsonl');
    const res = runCli(['report', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe('Sin outcomes para reportar.');
  });

  it('texto con datos imprime samples=n (numero, no undefined) y no toca el breaker', () => {
    const file = outFile('texto.jsonl');
    const breaker = path.join(tmp, 'breaker.json');
    escribirLineas(file, [lineaOk('architect', 'm-a', 100)]);
    const res = runCli(['report', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    // Una sola linea con samples=1 (numero), sin 'undefined'
    expect(res.stdout.trim().split('\n').length).toBe(1);
    expect(res.stdout).toContain('samples=1');
    expect(res.stdout).not.toContain('samples=undefined');
    expect(res.stdout).toMatch(/architect m-a attempts=1 ok=1 fail=0/);
    // report es read-only: no crea el breaker
    expect(fs.existsSync(breaker)).toBe(false);
  });

  it('JSON determinista: dos ejecuciones iguales', () => {
    const file = outFile('det.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 100),
      lineaErr('architect', 'm-a', 300),
      lineaOk('reviewer', 'm-c', 50),
    ]);
    const r1 = runCli(['report', '--json', '--outcomes-file', file]);
    const r2 = runCli(['report', '--json', '--outcomes-file', file]);
    expect(r1.code).toBe(0);
    expect(r2.code).toBe(0);
    expect(r1.stdout).toBe(r2.stdout);
    const doc = parseJson(r1.stdout);
    expect(doc.minSamples).toBe(3);
    expect(doc.roles.length).toBe(2);
    // p50/p95 siempre numeros (attempts>=1) (F-07)
    for (const rol of doc.roles) {
      for (const m of rol.models) {
        expect(typeof m.latencyMs.p50).toBe('number');
        expect(typeof m.latencyMs.p95).toBe('number');
        expect(m.attempts).toBe(m.ok + m.fail);
      }
    }
  });

  it('--role filtra y valida contra catalogo (INVALID_ROLE si no existe) (F-08)', () => {
    const file = outFile('filtro.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 100),
      lineaOk('reviewer', 'm-c', 50),
    ]);
    const rolValido = runCli(['report', '--role', 'architect', '--json', '--outcomes-file', file]);
    expect(rolValido.code).toBe(0);
    expect(parseJson(rolValido.stdout).roles.map((r) => r.role)).toEqual(['architect']);

    const rolInvalido = runCli(['report', '--role', 'rol-que-no-existe', '--json', '--outcomes-file', file]);
    expect(rolInvalido.code).toBe(2);
    expect(parseJson(rolInvalido.stdout).code).toBe('INVALID_ROLE');
  });

  it('--role filtra por rol del catálogo presente en las líneas (F-08)', () => {
    const file = outFile('rol-filtro.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 100),
      lineaOk('reviewer', 'm-c', 50),
    ]);
    const res = runCli(['report', '--role', 'reviewer', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout).roles.map((r) => r.role)).toEqual(['reviewer']);
  });

  it('--role de report con rol fuera del catálogo => INVALID_ROLE exit 2 (F-08)', () => {
    const file = outFile('rol-fuera.jsonl');
    escribirLineas(file, [lineaOk('rol-inventado', 'm-x', 100)]);
    const res = runCli(['report', '--role', 'rol-inventado', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('INVALID_ROLE');
  });

  it('--min-samples invalido => USAGE exit 2', () => {
    const file = outFile('ms.jsonl');
    const res = runCli(['report', '--min-samples', 'abc', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });

  it('--min-samples determina insufficientData y ranking', () => {
    const file = outFile('ms2.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 100),
      lineaOk('architect', 'm-a', 100),
      lineaOk('architect', 'm-a', 100), // 3 >= minSamples 3 => suficiente
      lineaOk('architect', 'm-b', 100),   // 1 < 3 => insuficiente
    ]);
    const res = runCli(['report', '--min-samples', '3', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    const ma = doc.roles[0].models.find((m) => m.model === 'm-a');
    const mb = doc.roles[0].models.find((m) => m.model === 'm-b');
    expect(ma.insufficientData).toBe(false);
    expect(ma.rank).toBe(1);
    expect(mb.insufficientData).toBe(true);
    expect(mb.rank).toBe(null);
    // suficiente antes que insuficiente
    expect(doc.roles[0].models[0].model).toBe('m-a');
    expect(doc.roles[0].models[1].model).toBe('m-b');
  });

  it('render numerico estable: failedRate String(n), p50/p95 numero', () => {
    const file = outFile('render.jsonl');
    escribirLineas(file, [
      lineaOk('architect', 'm-a', 10),
      lineaErr('architect', 'm-a', 30),
    ]);
    const res = runCli(['report', '--json', '--outcomes-file', file]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    const m = doc.roles[0].models[0];
    expect(m.failedRate).toBe(0.5);
    expect(m.latencyMs.p50).toBe(10);
    expect(m.latencyMs.p95).toBe(30);
  });
});

// ---------------------------------------------------------------------------
// F-03: combinaciones invalidas de opciones (USAGE exit 2)
// ---------------------------------------------------------------------------

describe('models CLI — F-03 combinaciones invalidas', () => {
  const sf = (n = 'b.jsonl') => path.join(tmp, n);

  it('report + --record-failure => USAGE exit 2 (sin/json)', () => {
    const r1 = runCli(['report', '--role', 'architect', '--record-failure', 'x', '--json', '--outcomes-file', sf()]);
    expect(r1.code).toBe(2);
    expect(parseJson(r1.stdout).code).toBe('USAGE');
    const r2 = runCli(['report', '--role', 'architect', '--record-failure', 'x', '--outcomes-file', sf()]);
    expect(r2.code).toBe(2);
    expect(r2.stdout).toBe('');
    expect(r2.stderr).toContain('USAGE');
  });

  it('report + --latency-ms => USAGE exit 2', () => {
    const res = runCli(['report', '--latency-ms', '100', '--json', '--outcomes-file', sf()]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });

  it('record-outcome + --reset => USAGE exit 2', () => {
    const res = runCli([
      '--role', 'architect', '--record-outcome', 'ok', '--latency-ms', '100', '--reset',
      '--outcomes-file', sf(), '--json',
    ]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });

  it('resolucion (no report) + --outcomes-file => USAGE exit 2', () => {
    const res = runCli(['--role', 'architect', '--outcomes-file', sf(), '--json']);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });

  it('resolucion (no report) + --min-samples => USAGE exit 2', () => {
    const res = runCli(['--role', 'architect', '--min-samples', '3', '--json']);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });

  it('report + --state-summary => USAGE exit 2', () => {
    const res = runCli(['report', '--state-summary', '--json', '--outcomes-file', sf()]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).code).toBe('USAGE');
  });
});

// ---------------------------------------------------------------------------
// F-04: rol ausente salvo en report (stderr, stdout vacio, exit 2, sin JSON)
// ---------------------------------------------------------------------------

describe('models CLI — F-04 rol ausente', () => {
  it('models sin rol (resolucion) => stderr --role, stdout vacio, exit 2', () => {
    const res = runCli(['--json']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('--role');
  });

  it('record-outcome sin rol => stderr --role, stdout vacio, exit 2 (aunque --json) (F-04)', () => {
    const res = runCli([
      '--record-outcome', 'ok', '--latency-ms', '100', '--json',
    ]);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('--role');
  });

  it('report SIN rol es valido (no es F-04)', () => {
    const res = runCli(['report', '--json', '--outcomes-file', path.join(tmp, 'x.jsonl')]);
    expect(res.code).toBe(0);
    expect(parseJson(res.stdout)).toEqual({ minSamples: 3, roles: [] });
  });
});

// ---------------------------------------------------------------------------
// F-09: accion desconocida / args extra (stderr, exit 2, sin JSON)
// ---------------------------------------------------------------------------

describe('models CLI — F-09 accion desconocida / args extra', () => {
  it('models extra => stderr, exit 2, sin JSON, menciona la accion', () => {
    const res = runCli(['extra', '--json']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('extra');
  });

  it('models report extra (arg de mas) => commander exit 2 stderr', () => {
    const res = runCli(['report', '--json', 'arg-de-mas']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
  });

  it('--bogus => exit 2 stderr (menciona la opcion)', () => {
    const res = runCli(['--role', 'architect', '--bogus']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('bogus');
  });
});

// ---------------------------------------------------------------------------
// state-summary (Q-036c): JSON y texto, no en errores, post-estado en mutantes
// ---------------------------------------------------------------------------

describe('models CLI — state-summary', () => {
  const sf = (n = 'b.json') => path.join(tmp, n);

  it('resolucion pura con --state-summary => JSON incluye stateSummary vacio', () => {
    const res = runCli(['--role', 'architect', '--state-summary', '--json', '--state-file', sf()]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.stateSummary).toEqual({ failedModels: [], failedFamilies: [] });
  });

  it('texto con --state-summary => segunda linea state-summary', () => {
    const res = runCli(['--role', 'architect', '--state-summary', '--state-file', sf()]);
    expect(res.code).toBe(0);
    const lineas = res.stdout.trim().split('\n');
    expect(lineas.length).toBe(2);
    expect(lineas[0]).toMatch(/^architect /);
    expect(lineas[1]).toBe('state-summary failedModels=[] failedFamilies=[]');
  });

  it('--record-failure --state-summary => stateSummary post-escritura', () => {
    const archivo = sf();
    const primario = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
    runCli(['--role', 'architect', '--record-failure', primario, '--json', '--state-file', archivo]);
    const res = runCli(['--role', 'architect', '--state-summary', '--json', '--state-file', archivo]);
    expect(res.code).toBe(0);
    const doc = parseJson(res.stdout);
    expect(doc.stateSummary.failedModels).toEqual([primario]);
    expect(doc.stateSummary.failedFamilies).toEqual(['nemotron-3.5-super-vl-120b-a12b']);
  });

  it('--state-summary NO presente en errores (INVALID_ROLE)', () => {
    const res = runCli(['--role', 'rol-inexistente', '--state-summary', '--json', '--state-file', sf()]);
    expect(res.code).toBe(2);
    const doc = parseJson(res.stdout);
    expect(doc.stateSummary).toBeUndefined();
  });

  it('--state-summary no modifica estado (modo puro no escribe)', () => {
    const archivo = sf('no-write.json');
    expect(fs.existsSync(archivo)).toBe(false);
    const res = runCli(['--role', 'architect', '--state-summary', '--json', '--state-file', archivo]);
    expect(res.code).toBe(0);
    expect(fs.existsSync(archivo)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Regresion Q-036b (resolucion, record-failure, reset, exclude-family, estado corrupto)
// ---------------------------------------------------------------------------

describe('models CLI — regresion Q-036b', () => {
  it('--bogus opcion desconocida en resolucion => exit 2 stderr', () => {
    const res = runCli(['--role', 'architect', '--bogus']);
    expect(res.code).toBe(2);
    expect(res.stdout).toBe('');
  });

  it('rol inexistente => INVALID_ROLE exit 2 JSON', () => {
    const res = runCli(['--role', 'rol-inexistente', '--json', '--state-file', path.join(tmp, 'b.json')]);
    expect(res.code).toBe(2);
    expect(parseJson(res.stdout).error.code).toBe('INVALID_ROLE');
  });
});

// Helper local para evitar referencia a funcion no definida arriba
function PRIMARIO() {
  return 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
}
