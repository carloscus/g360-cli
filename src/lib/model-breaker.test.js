/**
 * @file src/lib/model-breaker.test.js
 * @description Tests del breaker de persistencia de fallos de modelo.
 * FS real con mkdtemp; nunca toca ~/.g360 real.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import {
  resolveModelBreaker,
  recordFailure,
  resetRole,
  cargarEstado,
  serializarEstado,
  estadoVacio,
  ERROR_CODES,
  DEFAULT_STATE_FILE,
} from './model-breaker.js';

const ROLE = 'architect';
const PRIMARIO = 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none';
const SEGUNDO = 'opencode-go/deepseek-v4.1-flash#high';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-breaker-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

function stateFile(nombre = 'breaker.json') {
  return path.join(tmp, nombre);
}

function escribirEstadoManual(file, estado) {
  fs.writeFileSync(file, serializarEstado(estado), 'utf8');
}

describe('model-breaker — estado por defecto y lectura', () => {
  it('archivo ausente => estado vacio (sin escribir)', () => {
    const file = stateFile('no-existe.json');
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(0);
    expect(res.model).toBe(PRIMARIO);
    expect(res.position).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('DEFAULT_STATE_FILE apunta bajo el home (sin tocarlo en tests)', () => {
    expect(DEFAULT_STATE_FILE).toContain('.g360');
    expect(DEFAULT_STATE_FILE).toContain('state');
    expect(DEFAULT_STATE_FILE).toContain('model-breaker.json');
  });

  it('estado vacio serializa canonico con version 1 y newline final', () => {
    const bytes = serializarEstado(estadoVacio());
    expect(bytes.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(bytes);
    expect(parsed.version).toBe(1);
    expect(parsed.roles).toEqual({});
  });

  it('cargarEstado de JSON invalido => STATE_INVALID sin sobrescribir', () => {
    const file = stateFile('corrupto.json');
    fs.writeFileSync(file, '{ no es json', 'utf8');
    const antes = fs.readFileSync(file, 'utf8');
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(1);
    expect(res.error.code).toBe(ERROR_CODES.STATE_INVALID);
    expect(fs.readFileSync(file, 'utf8')).toBe(antes); // no sobrescribió
  });

  it('cargarEstado con version distinta a 1 => STATE_INVALID', () => {
    const file = stateFile('version.json');
    escribirEstadoManual(file, { version: 2, roles: {} });
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(1);
    expect(res.error.code).toBe(ERROR_CODES.STATE_INVALID);
  });

  it('cargarEstado con campo desconocido en raiz => STATE_INVALID', () => {
    const file = stateFile('campo.json');
    escribirEstadoManual(file, { version: 1, roles: {}, foo: 'bar' });
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(1);
    expect(res.error.code).toBe(ERROR_CODES.STATE_INVALID);
  });

  it('cargarEstado con reasons clave fuera de failedModels => STATE_INVALID', () => {
    const file = stateFile('reasons.json');
    escribirEstadoManual(file, {
      version: 1,
      roles: {
        [ROLE]: {
          failedModels: [PRIMARIO],
          failedFamilies: ['nemotron-3.5-super-vl-120b-a12b'],
          reasons: { PRIMARIO: 'quota', 'otro-modelo': null },
        },
      },
    });
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(1);
    expect(res.error.code).toBe(ERROR_CODES.STATE_INVALID);
  });
});

describe('model-breaker — resolucion pura (modo puro, no escribe)', () => {
  it('resuelve primario en posicion 0', () => {
    const file = stateFile();
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(0);
    expect(res.model).toBe(PRIMARIO);
    expect(res.family).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(res.position).toBe(0);
    expect(res.exhausted).toBe(false);
    expect(fs.existsSync(file)).toBe(false); // modo puro nunca escribe
  });

  it('resolucion repetida => mismo resultado y bytes/mtime intactos', () => {
    const file = stateFile();
    const a = resolveModelBreaker(ROLE, { stateFile: file });
    const antesExiste = fs.existsSync(file);
    const antesBytes = antesExiste ? fs.readFileSync(file) : null;
    const antesMtime = antesExiste ? fs.statSync(file).mtimeMs : null;
    const b = resolveModelBreaker(ROLE, { stateFile: file });
    expect(b).toEqual(a);
    expect(fs.existsSync(file)).toBe(antesExiste);
    if (antesExiste) {
      expect(fs.readFileSync(file)).toEqual(antesBytes);
      expect(fs.statSync(file).mtimeMs).toBe(antesMtime);
    }
  });

  it('motivo compuesto "quota expirada" => solo aplica la regla quota (no matchea "expirado" por la "a")', () => {
    const file = stateFile();
    // architect[0] es #none; con quota se salta -> siguiente con proveedor.
    // "quota expirada" incluye 'quota' pero no 'expirado' => solo quota.
    const res = resolveModelBreaker(ROLE, { stateFile: file, reason: 'quota expirada' });
    expect(res.code).toBe(0);
    expect(res.model).toBe('opencode-go/deepseek-v4.1-flash#high');
    expect(res.position).toBe(1);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('model-breaker — record-failure (mutante)', () => {
  it('persiste modelo + familia + reason y resuelve el siguiente', () => {
    const file = stateFile();
    const pers = recordFailure(file, ROLE, PRIMARIO, 'quota');
    expect(pers.code).toBe(0);
    expect(pers.wrote).toBe(true);
    const res = resolveModelBreaker(ROLE, { stateFile: file, reason: 'quota' });
    expect(res.code).toBe(0);
    expect(res.model).toBe(SEGUNDO);
    expect(res.position).toBe(1);
    // Estado guardado: modelo y familia fallados
    const estado = cargarEstado(file).state;
    expect(estado.roles[ROLE].failedModels).toEqual([PRIMARIO]);
    expect(estado.roles[ROLE].failedFamilies).toEqual(['nemotron-3.5-super-vl-120b-a12b']);
    expect(estado.roles[ROLE].reasons).toEqual({ [PRIMARIO]: 'quota' });
  });

  it('sin reason => reasons[modelo] null', () => {
    const file = stateFile();
    recordFailure(file, ROLE, PRIMARIO, null);
    const estado = cargarEstado(file).state;
    expect(estado.roles[ROLE].reasons).toEqual({ [PRIMARIO]: null });
  });

  it('re-registrar actualiza motivo y no duplica', () => {
    const file = stateFile();
    recordFailure(file, ROLE, PRIMARIO, 'quota');
    recordFailure(file, ROLE, PRIMARIO, 'expirado');
    const estado = cargarEstado(file).state;
    expect(estado.roles[ROLE].failedModels).toEqual([PRIMARIO]);
    expect(estado.roles[ROLE].reasons).toEqual({ [PRIMARIO]: 'expirado' });
  });

  it('preserva otros roles', () => {
    const file = stateFile();
    escribirEstadoManual(file, {
      version: 1,
      roles: {
        reviewer: { failedModels: ['opencode-go/glm-5.3#max'], failedFamilies: ['glm-5.3'], reasons: { 'opencode-go/glm-5.3#max': 'credencial' } },
      },
    });
    recordFailure(file, ROLE, PRIMARIO, 'quota');
    const estado = cargarEstado(file).state;
    expect(estado.roles.reviewer.failedModels).toEqual(['opencode-go/glm-5.3#max']);
    expect(estado.roles[ROLE].failedModels).toEqual([PRIMARIO]);
  });

  it('modelo no perteneciente a la fila => INVALID_MODEL sin escribir', () => {
    const file = stateFile();
    const antes = fs.existsSync(file);
    const pers = recordFailure(file, ROLE, 'modelo-inexistente#x', 'quota');
    expect(pers.code).toBe(2);
    expect(pers.error.code).toBe(ERROR_CODES.INVALID_MODEL);
    expect(fs.existsSync(file)).toBe(antes);
  });
});

describe('model-breaker — reset (mutante)', () => {
  it('elimina solo el estado del rol y vuelve al primario', () => {
    const file = stateFile();
    recordFailure(file, ROLE, PRIMARIO, 'quota');
    const rst = resetRole(file, ROLE);
    expect(rst.code).toBe(0);
    expect(rst.wrote).toBe(true);
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.model).toBe(PRIMARIO);
    expect(res.position).toBe(0);
    const estado = cargarEstado(file).state;
    expect(estado.roles[ROLE]).toBeUndefined();
  });

  it('rol no presente => no escribe (wrote false)', () => {
    const file = stateFile();
    const rst = resetRole(file, ROLE);
    expect(rst.code).toBe(0);
    expect(rst.wrote).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('archivo inexistente => no crea archivo', () => {
    const file = stateFile('nada.json');
    expect(fs.existsSync(file)).toBe(false);
    const rst = resetRole(file, ROLE);
    expect(rst.code).toBe(0);
    expect(rst.wrote).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('model-breaker — fila agotada', () => {
  it('modo puro: agotado => exit 3 sin escribir', () => {
    const file = stateFile();
    // Persiste los 5 modelos de architect (modo mutante) para agotar.
    const modelos = [
      PRIMARIO,
      'opencode-go/deepseek-v4.1-flash#high',
      'opencode-go/minimax-m3.1-flash#high',
      'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b#high',
      'openrouter/anthropic/claude-sonnet-5.6#high',
    ];
    for (const m of modelos) {
      recordFailure(file, ROLE, m, 'quota');
    }
    const antesBytes = fs.readFileSync(file);
    const antesMtime = fs.statSync(file).mtimeMs;
    // Resolucion modo puro (no escribe)
    const res = resolveModelBreaker(ROLE, { stateFile: file });
    expect(res.code).toBe(3);
    expect(res.exhausted).toBe(true);
    expect(res.model).toBe(null);
    expect(res.family).toBe(null);
    expect(res.position).toBe(null);
    // Sin escritura: bytes y mtime intactos
    expect(fs.readFileSync(file)).toEqual(antesBytes);
    expect(fs.statSync(file).mtimeMs).toBe(antesMtime);
  });
});

describe('model-breaker — exclude-family (no persiste)', () => {
  it('filtra familias excluidas sin modificar el estado', () => {
    const file = stateFile();
    // Bloquear familia del primario (nemotron) => resuelve el segundo
    const res = resolveModelBreaker(ROLE, {
      stateFile: file,
      excludedFamilies: ['nemotron-3.5-super-vl-120b-a12b'],
    });
    expect(res.code).toBe(0);
    expect(res.model).toBe(SEGUNDO);
    // El estado no se persiste (modo puro)
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('model-breaker — STATE_IO (F-03 / F-04)', () => {
  it('state-file apuntando a un directorio => STATE_IO (EISDIR)', () => {
    const dir = path.join(tmp, 'un-directorio');
    fs.mkdirSync(dir);
    const res = resolveModelBreaker(ROLE, { stateFile: dir });
    expect(res.code).toBe(1);
    expect(res.error.code).toBe(ERROR_CODES.STATE_IO);
  });

  it('destino simbolico es rechazado (STATE_IO)', () => {
    const real = path.join(tmp, 'real.json');
    fs.writeFileSync(real, serializarEstado(estadoVacio()), 'utf8');
    const link = path.join(tmp, 'link.json');
    let soporteSymlink = false;
    try {
      fs.createSymlinkSync(real, link, 'file');
      soporteSymlink = true;
    } catch {
      // Entorno Windows sin permiso para symlinks de archivo: F-04 está
      // implementado en validarDestino (lstat + isSymbolicLink) pero no se
      // puede ejercer en este entorno. No se falla el test por el entorno.
    }
    if (!soporteSymlink) {
      // Con un archivo real (no simbolico) la operacion debe funcionar.
      const pers = recordFailure(real, ROLE, PRIMARIO, 'quota');
      expect(pers.code).toBe(0);
      return;
    }
    const pers = recordFailure(link, ROLE, PRIMARIO, 'quota');
    expect(pers.code).toBe(1);
    expect(pers.error.code).toBe(ERROR_CODES.STATE_IO);
  });

  it('componente intermedio simbolico es rechazado (STATE_IO)', () => {
    const targetDir = path.join(tmp, 'target-real');
    fs.mkdirSync(targetDir);
    const linkDir = path.join(tmp, 'link-dir');
    let soporteSymlink = false;
    try {
      fs.createSymlinkSync(targetDir, linkDir, 'junction');
      soporteSymlink = true;
    } catch {
      // Entorno Windows sin permiso para junctions: F-04 está implementado
      // en validarComponentesExistentes pero no se puede ejercer aqui.
    }
    if (!soporteSymlink) {
      const file = path.join(targetDir, 'archivo.json');
      const pers = recordFailure(file, ROLE, PRIMARIO, 'quota');
      expect(pers.code).toBe(0);
      return;
    }
    const file = path.join(linkDir, 'archivo.json');
    const pers = recordFailure(file, ROLE, PRIMARIO, 'quota');
    expect(pers.code).toBe(1);
    expect(pers.error.code).toBe(ERROR_CODES.STATE_IO);
  });

  it('no deja temporales residuales tras escritura exitosa', () => {
    const file = stateFile();
    recordFailure(file, ROLE, PRIMARIO, 'quota');
    const entries = fs.readdirSync(tmp);
    const temporales = entries.filter((e) => e.startsWith(path.basename(file) + '.tmp'));
    expect(temporales).toEqual([]);
  });
});

describe('model-breaker — determinismo byte a byte', () => {
  it('escritura canonica produce los mismos bytes para el mismo estado', () => {
    const file1 = stateFile('a.json');
    const file2 = stateFile('b.json');
    recordFailure(file1, ROLE, PRIMARIO, 'quota');
    recordFailure(file2, ROLE, PRIMARIO, 'quota');
    expect(fs.readFileSync(file1, 'utf8')).toBe(fs.readFileSync(file2, 'utf8'));
  });

  it('DEFAULT_STATE_FILE apunta a ~/.g360/state/model-breaker.json y los tests solo usan --state-file temporal', () => {
    expect(DEFAULT_STATE_FILE).toBe(path.join(os.homedir(), '.g360', 'state', 'model-breaker.json'));
    // Los tests de este archivo solo escriben/leen via --state-file bajo os.tmpdir();
    // nunca tocan DEFAULT_STATE_FILE (precondicion de maquina, no se aserta).
  });
});
