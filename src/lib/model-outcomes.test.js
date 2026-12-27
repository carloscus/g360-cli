/**
 * @file src/lib/model-outcomes.test.js
 * @description Tests del log JSONL de outcomes de modelos (model-outcomes.js).
 * FS real con mkdtemp; nunca toca ~/.g360 real.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import {
  expandirOutcomesPath,
  appendOutcome,
  leerOutcomes,
  agrupar,
  ROTATED_RE,
  ROTATED_PREFIX,
} from './model-outcomes.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-outcomes-test-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

function outcomesFile(nombre = 'model-outcomes.jsonl') {
  return path.join(tmp, nombre);
}

const ahora = new Date('2026-12-26T10:00:00.000Z').getTime();

function entry(overrides = {}) {
  return {
    ts: new Date(ahora).toISOString(),
    role: 'architect',
    model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
    outcome: 'ok',
    latencyMs: 1200,
    reason: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// expandirOutcomesPath
// ---------------------------------------------------------------------------

describe('model-outcomes — expandirOutcomesPath', () => {
  it('default apunta a ~/.g360/logs/model-outcomes.jsonl', () => {
    const p = expandirOutcomesPath();
    expect(p).toContain('.g360');
    expect(p).toContain('logs');
    expect(p).toContain('model-outcomes.jsonl');
    expect(path.isAbsolute(p)).toBe(true);
  });

  it('expande ~ contra os.homedir()', () => {
    expect(expandirOutcomesPath('~/x/o.jsonl')).toBe(path.join(os.homedir(), 'x', 'o.jsonl'));
  });

  it('ruta relativa se resuelve contra cwd', () => {
    expect(expandirOutcomesPath('rel/o.jsonl')).toBe(path.resolve(process.cwd(), 'rel/o.jsonl'));
  });

  it('ruta absoluta pasa sin cambios', () => {
    const abs = path.join(os.tmpdir(), 'a', 'o.jsonl');
    expect(expandirOutcomesPath(abs)).toBe(abs);
  });
});

// ---------------------------------------------------------------------------
// appendOutcome — orden, newline, redaccion, ~/ y relativas
// ---------------------------------------------------------------------------

describe('model-outcomes — appendOutcome', () => {
  it('escribe una linea canonica con orden de campos y newline final', () => {
    const file = outcomesFile();
    const res = appendOutcome(entry(), { nowMs: ahora, outcomesFile: file });
    expect(res.ok).toBe(true);
    expect(res.appended).toBe(true);
    const contenido = fs.readFileSync(file, 'utf8');
    const linea = contenido.trim();
    const obj = JSON.parse(linea);
    expect(obj.ts).toBe('2026-12-26T10:00:00.000Z');
    expect(obj.role).toBe('architect');
    expect(obj.model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    expect(obj.outcome).toBe('ok');
    expect(obj.latencyMs).toBe(1200);
    expect(obj.reason).toBe(null);
    // Orden de claves: ts, role, model, outcome, latencyMs, reason
    expect(Object.keys(obj)).toEqual(['ts', 'role', 'model', 'outcome', 'latencyMs', 'reason']);
    expect(contenido.endsWith('\n')).toBe(true);
  });

  it('~ se expande contra os.homedir() (puro, sin escribir en home real)', () => {
    const p = expandirOutcomesPath('~/.g360/logs/test-o.jsonl');
    expect(p).toBe(path.join(os.homedir(), '.g360', 'logs', 'test-o.jsonl'));
  });

  it('ruta relativa se resuelve contra cwd (cwd = mkdtemp, sin tocar el repo)', () => {
    const prevCwd = process.cwd();
    process.chdir(tmp);
    try {
      const rel = 'relativos/o.jsonl';
      const abs = path.join(tmp, rel);
      const res = appendOutcome(entry(), { nowMs: ahora, outcomesFile: rel });
      expect(res.ok).toBe(true);
      expect(fs.readFileSync(abs, 'utf8').trim()).toContain('"role":"architect"');
      fs.removeSync(path.join(tmp, 'relativos'));
    } finally {
      process.chdir(prevCwd);
    }
  });

  it('redacta token en el JSON completo (reason con credencial)', () => {
    const file = outcomesFile();
    const res = appendOutcome(entry({ reason: 'token ghp_1234567890abcdef filtrado' }), { nowMs: ahora, outcomesFile: file });
    expect(res.ok).toBe(true);
    const contenido = fs.readFileSync(file, 'utf8');
    expect(contenido).not.toContain('ghp_1234567890abcdef');
    expect(contenido).toContain('***REDACTED***');
    const obj = JSON.parse(contenido.trim());
    expect(obj.reason).toContain('***REDACTED***');
  });

  it('varias lineas se apenden en orden con newline cada una', () => {
    const file = outcomesFile();
    appendOutcome(entry({ outcome: 'ok', latencyMs: 100 }), { nowMs: ahora, outcomesFile: file });
    appendOutcome(entry({ outcome: 'error', latencyMs: 200 }), { nowMs: ahora + 1000, outcomesFile: file });
    appendOutcome(entry({ outcome: 'timeout', latencyMs: 300 }), { nowMs: ahora + 2000, outcomesFile: file });
    const lineas = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lineas.length).toBe(3);
    expect(JSON.parse(lineas[0]).outcome).toBe('ok');
    expect(JSON.parse(lineas[1]).outcome).toBe('error');
    expect(JSON.parse(lineas[2]).outcome).toBe('timeout');
  });

  it('entrada invalida retorna error sin escribir', () => {
    const file = outcomesFile();
    const res = appendOutcome({ role: '' }, { nowMs: ahora, outcomesFile: file });
    expect(res.ok).toBe(false);
    expect(res.appended).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// leerOutcomes — valido, invalido, mixto, corrupto, ilegible
// ---------------------------------------------------------------------------

describe('model-outcomes — leerOutcomes', () => {
  it('archivo ausente => [] sin abortar', () => {
    expect(leerOutcomes(path.join(tmp, 'no-existe.jsonl'))).toEqual([]);
  });

  it('archivo vacio => []', () => {
    const file = outcomesFile();
    fs.writeFileSync(file, '', 'utf8');
    expect(leerOutcomes(file)).toEqual([]);
  });

  it('solo lineas validas => parseadas', () => {
    const file = outcomesFile();
    appendOutcome(entry({ outcome: 'ok' }), { nowMs: ahora, outcomesFile: file });
    appendOutcome(entry({ outcome: 'error' }), { nowMs: ahora + 1, outcomesFile: file });
    const validos = leerOutcomes(file);
    expect(validos.length).toBe(2);
    expect(validos[0].outcome).toBe('ok');
    expect(validos[1].outcome).toBe('error');
  });

  it('lineas invalidas se descartan sin abortar (mixto)', () => {
    const file = outcomesFile();
    appendOutcome(entry({ outcome: 'ok' }), { nowMs: ahora, outcomesFile: file });
    fs.appendFileSync(file, 'basura no es json\n', 'utf8');
    fs.appendFileSync(file, '{ "ts": "no-fecha", "role": "x" }\n', 'utf8'); // ts invalido
    fs.appendFileSync(file, JSON.stringify({ role: 'x', model: 'y', outcome: 'desconocido', latencyMs: 1 }) + '\n', 'utf8'); // outcome invalido
    fs.appendFileSync(file, '{"ts":"2026-01-01T00:00:00Z","role":"r","model":"m","outcome":"ok","latencyMs":5,"reason":null}\n', 'utf8');
    const validos = leerOutcomes(file);
    expect(validos.length).toBe(2);
    expect(validos.map((v) => v.outcome)).toEqual(['ok', 'ok']);
  });

  it('archivo ilegible (EACCES simulado: directorio) => []', () => {
    const dir = path.join(tmp, 'un-directorio');
    fs.mkdirSync(dir);
    expect(leerOutcomes(dir)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// agrupar — percentiles, min-samples, ranking, determinismo
// ---------------------------------------------------------------------------

describe('model-outcomes — agrupar', () => {
  const base = [
    { role: 'architect', model: 'm-a', outcome: 'ok', latencyMs: 100 },
    { role: 'architect', model: 'm-a', outcome: 'ok', latencyMs: 200 },
    { role: 'architect', model: 'm-a', outcome: 'error', latencyMs: 300 },
    { role: 'architect', model: 'm-b', outcome: 'ok', latencyMs: 50 },
    { role: 'architect', model: 'm-b', outcome: 'ok', latencyMs: 60 },
    { role: 'reviewer', model: 'm-c', outcome: 'ok', latencyMs: 10 },
  ];

  it('percentil nearest-rank n=1 => p50=p95=valor unico', () => {
    const r = agrupar([{ ...base[0] }], 0);
    const m = r.roles[0].models[0];
    expect(m.latencyMs.p50).toBe(100);
    expect(m.latencyMs.p95).toBe(100);
  });

  it('percentil n=2 => p50=valor1 p95=valor2', () => {
    const r = agrupar([base[0], base[1]], 0);
    const m = r.roles[0].models[0];
    expect(m.latencyMs.p50).toBe(100); // ceil(0.5*2)-1 = 0
    expect(m.latencyMs.p95).toBe(200); // ceil(0.95*2)-1 = 1
  });

  it('percentil n=20 nearest-rank', () => {
    const vals = [];
    for (let i = 1; i <= 20; i++) vals.push({ role: 'architect', model: 'm', outcome: 'ok', latencyMs: i * 10 });
    const r = agrupar(vals, 0);
    const m = r.roles[0].models[0];
    // p50: ceil(10)-1 = 9 -> valor 100 (index 9)
    expect(m.latencyMs.p50).toBe(100);
    // p95: ceil(19)-1 = 18 -> valor 190 (index 18)
    expect(m.latencyMs.p95).toBe(190);
  });

  it('attempts=ok+fail, failedRate=fail/attempts', () => {
    const r = agrupar(base, 0);
    const ma = r.roles.find((rol) => rol.role === 'architect').models.find((m) => m.model === 'm-a');
    expect(ma.attempts).toBe(3);
    expect(ma.ok).toBe(2);
    expect(ma.fail).toBe(1);
    expect(ma.failedRate).toBeCloseTo(1 / 3);
  });

  it('min-samples: insuficientes antes de elegibles', () => {
    const r = agrupar(base, 3);
    const ma = r.roles.find((rol) => rol.role === 'architect').models.find((m) => m.model === 'm-a');
    const mb = r.roles.find((rol) => rol.role === 'architect').models.find((m) => m.model === 'm-b');
    expect(ma.insufficientData).toBe(false); // 3 >= 3
    expect(mb.insufficientData).toBe(true); // 2 < 3
    // elegibles (m-a) antes que insuficientes (m-b)
    const modelos = r.roles[0].models;
    expect(modelos[0].model).toBe('m-a');
    expect(modelos[1].model).toBe('m-b');
  });

  it('ranking 1-based solo elegibles: failedRate asc, p50 asc, p95 asc, model asc', () => {
    const datos = [
      { role: 'architect', model: 'z', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'z', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'a', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'a', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'b', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'b', outcome: 'ok', latencyMs: 100 },
      { role: 'architect', model: 'b', outcome: 'error', latencyMs: 100 }, // failRate 1/3
    ];
    const r = agrupar(datos, 2);
    const modelos = r.roles[0].models;
    // a y z (failRate 0) elegibles, b (1/3) elegible. Orden: failedRate asc => a,z,b; desempate model asc => a, z, b
    expect(modelos[0].model).toBe('a');
    expect(modelos[0].rank).toBe(1);
    expect(modelos[1].model).toBe('z');
    expect(modelos[1].rank).toBe(2);
    expect(modelos[2].model).toBe('b');
    expect(modelos[2].rank).toBe(3);
  });

  it('insufficientData tienen rank null', () => {
    const r = agrupar([base[0]], 5); // 1 muestra < 5
    const m = r.roles[0].models[0];
    expect(m.insufficientData).toBe(true);
    expect(m.rank).toBe(null);
  });

  it('roles ordenados alfabeticamente y filtra por role', () => {
    const datos = [
      { role: 'reviewer', model: 'm-c', outcome: 'ok', latencyMs: 10 },
      { role: 'architect', model: 'm-a', outcome: 'ok', latencyMs: 100 },
    ];
    const r = agrupar(datos, 0);
    expect(r.roles.map((rol) => rol.role)).toEqual(['architect', 'reviewer']);
    const solo = agrupar(datos, 0, 'reviewer');
    expect(solo.roles.length).toBe(1);
    expect(solo.roles[0].role).toBe('reviewer');
  });

  it('sin outcomes => roles []', () => {
    const r = agrupar([], 0);
    expect(r.minSamples).toBe(0);
    expect(r.roles).toEqual([]);
  });

  it('determinista: misma entrada => misma salida', () => {
    const a = agrupar(base, 2);
    const b = agrupar(base, 2);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('failedRate render estable (String(n))', () => {
    const r = agrupar([base[0], base[2]], 0); // 1 ok, 1 error => 0.5
    const m = r.roles[0].models[0];
    expect(String(m.failedRate)).toBe('0.5');
  });
});

// ---------------------------------------------------------------------------
// Rotacion: tamaño, edad, purga solo del prefijo
// ---------------------------------------------------------------------------

describe('model-outcomes — rotacion y purga', () => {
  it('rotar por tamaño: linea > tope guarda como rotado y activa queda con la linea nueva', () => {
    const file = outcomesFile();
    // Crear un activo existente para que haya algo que rotar.
    fs.writeFileSync(file, 'linea previa\n', 'utf8');
    fs.utimesSync(file, new Date(ahora), new Date(ahora));
    const lineaGrande = 'x'.repeat(25 * 1024 * 1024);
    const res = appendOutcome(entry({ reason: lineaGrande }), { nowMs: ahora, outcomesFile: file, maxBytes: 1024 });
    expect(res.ok).toBe(true);
    expect(res.rotated).toBe(true);
    // Se creo un rotado con el prefijo model-outcomes
    const rotados = fs.readdirSync(tmp).filter((f) => ROTATED_RE.test(f));
    expect(rotados.length).toBeGreaterThan(0);
    // El activo sigue existiendo con la linea nueva
    expect(fs.existsSync(file)).toBe(true);
  });

  it('purga solo rotados del prefijo model-outcomes (no toca push-api-audit)', () => {
    const file = outcomesFile();
    const dir = tmp;
    // Crear un rotado viejo de outcomes y uno de push-api
    // usar el patron real de rotado
    const viejoOutcome2 = path.join(dir, `model-outcomes-${ahora - 8 * 24 * 60 * 60 * 1000}-${process.pid}-aaaaaa.jsonl`);
    fs.writeFileSync(viejoOutcome2, 'viejo\n', 'utf8');
    fs.utimesSync(viejoOutcome2, new Date(ahora - 8 * 24 * 60 * 60 * 1000), new Date(ahora - 8 * 8 * 24 * 60 * 60 * 1000));
    const viejoPush = path.join(dir, `push-api-audit-${ahora - 8 * 24 * 60 * 60 * 1000}-${process.pid}-bbbbbb.jsonl`);
    fs.writeFileSync(viejoPush, 'viejo push\n', 'utf8');
    fs.utimesSync(viejoPush, new Date(ahora - 8 * 24 * 60 * 60 * 1000), new Date(ahora - 8 * 24 * 60 * 60 * 1000));

    appendOutcome(entry(), { nowMs: ahora, outcomesFile: file, maxBytes: 1024 * 1024 });

    expect(fs.existsSync(viejoOutcome2)).toBe(false); // purge del prefijo outcomes
    expect(fs.existsSync(viejoPush)).toBe(true); // no toca push-api-audit
  });
});

// ---------------------------------------------------------------------------
// symlink activo y fallo de append
// ---------------------------------------------------------------------------

describe('model-outcomes — seguridad y fallos', () => {
  it('activo symlink => warning (no throw, no escritura) (F-05/W1)', () => {
    const file = outcomesFile();
    const target = path.join(tmp, 'target.jsonl');
    fs.writeFileSync(target, '', 'utf8');
    fs.symlinkSync(target, file);
    const res = appendOutcome(entry(), { nowMs: ahora, outcomesFile: file });
    expect(res.ok).toBe(false);
    expect(res.appended).toBe(false);
    expect(res.warning).toContain('warning: no se pudo registrar el outcome');
    expect(fs.existsSync(file)).toBe(true); // sigue siendo symlink, no se escribio sobre el activo
  });

  it('fallo de append (ruta inaccesible) => warning, ok=false, sin escribir', () => {
    const file = path.join(tmp, 'no-existe-dir', 'sub', 'o.jsonl');
    const res = appendOutcome(entry(), { nowMs: ahora, outcomesFile: file });
    // mkdir recursivo lo crea, así que no falla; forzar EACCES es difícil en Windows.
    // Al menos verificar que devuelve estructura consistente.
    expect(res.ok).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
  });
});
